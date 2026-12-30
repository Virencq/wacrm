'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag } from '@/types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CONTACT_SELECTION_LIMIT, customerSelectionLabel, toggleCustomer, toggleCustomerPage, summarizeAssignments, type SelectedCustomer } from '@/lib/contacts/sales-selection';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Search,
  Plus,
  Upload,
  MoreHorizontal,
  Pencil,
  Trash2,
  Loader2,
  Users,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Filter,
  X,
} from 'lucide-react';
import { ContactForm } from '@/components/contacts/contact-form';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { ImportModal } from '@/components/contacts/import-modal';
import { CustomFieldsManager } from '@/components/contacts/custom-fields-manager';
import { useCan } from '@/hooks/use-can';
import { useAuth } from '@/hooks/use-auth';
import { AssignSalesDialog } from '@/components/contacts/assign-sales-dialog';
import { GatedButton } from '@/components/ui/gated-button';
import { useLocale, useTranslations } from 'next-intl';
import {
  contactSearchFilter,
  contactSearchPattern,
} from '@/lib/contacts/search-filter';
import { pageAfterRangeError, pageAfterShrink } from '@/lib/contacts/page-bounds';

const PAGE_SIZES = [25, 50, 100] as const;
type ContactPageSize = (typeof PAGE_SIZES)[number];

interface ContactWithTags extends Contact {
  tags?: Tag[];
  salesAssignment?: string;
}

// Native checkbox sizing avoids the collapsed unchecked control on the Contacts table.
function ContactCheckbox({ checked, mixed = false, disabled, label, onChange }: {
  checked: boolean; mixed?: boolean; disabled?: boolean; label: string; onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = mixed; }, [mixed]);
  return <input ref={ref} type="checkbox" checked={checked} aria-label={label}
    title={label} disabled={disabled} onChange={onChange}
    className="block size-5 shrink-0 appearance-auto cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-primary" />;
}

export default function ContactsPage() {
  const t = useTranslations('Contacts.page');
  const locale = useLocale();
  const tGate = useTranslations('GatedButton');
  const supabase = createClient();
  const { profile, accountId } = useAuth();
  const canAssign = profile?.account_role === 'owner' && !!accountId;
  const canEdit = useCan('edit-settings');
  const canEditSettings = useCan('edit-settings');

  const [contacts, setContacts] = useState<ContactWithTags[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<ContactPageSize>(25);
  const [totalCount, setTotalCount] = useState(0);
  // Tag filter — contacts shown must have ANY of these tags (OR).
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [editContactTags, setEditContactTags] = useState<ContactTag[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Contact | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Selection is scoped to the signed-in account and survives paging/search.
  const [selection, setSelection] = useState<{ account: string | null; items: Map<string, SelectedCustomer> }>({ account: null, items: new Map() });
  const selected = selection.account === accountId ? selection.items : new Map<string, SelectedCustomer>();
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleteIds, setBulkDeleteIds] = useState<string[]>([]);
  const [assignmentCustomers, setAssignmentCustomers] = useState<SelectedCustomer[] | null>(null);
  const [unassignAllOpen, setUnassignAllOpen] = useState(false);
  const [unassigning, setUnassigning] = useState(false);
  const unassigningRef = useRef(false);

  async function unassignAllOpenLeads() {
    if (!canAssign || !accountId || unassigningRef.current) return;
    unassigningRef.current = true;
    setUnassigning(true);
    try {
      const { data, error } = await supabase.rpc('unassign_all_open_sales_leads', { p_account_id: accountId });
      if (error) throw error;
      toast.success(`Removed assignments from ${Number(data)} open lead(s).`);
      updateSelection(() => new Map());
      setUnassignAllOpen(false);
      void fetchContacts();
    } catch {
      toast.error('Could not remove assignments. Check the database update and try again.');
    } finally {
      unassigningRef.current = false;
      setUnassigning(false);
    }
  }
  function updateSelection(update: (items: Map<string, SelectedCustomer>) => Map<string, SelectedCustomer>) {
    setSelection(prev => ({ account: accountId, items: update(prev.account === accountId ? prev.items : new Map()) }));
  }
  function removeSelected(ids: string[]) {
    updateSelection(prev => {
      const next = new Map(prev);
      ids.forEach(id => next.delete(id));
      return next;
    });
  }
  function openAssignment(rows: SelectedCustomer[]) {
    if (canAssign && rows.length > 0 && rows.length <= CONTACT_SELECTION_LIMIT) setAssignmentCustomers(rows);
  }

  // All tags for display
  const [tagsMap, setTagsMap] = useState<Record<string, Tag>>({});

  // Guards against out-of-order fetch responses: each fetchContacts run
  // claims a sequence number and only the latest is allowed to commit its
  // results. Without this, rapidly toggling tag filters could let a slower
  // earlier request resolve last and render stale rows.
  const fetchSeq = useRef(0);

  const fetchTags = useCallback(async () => {
    const { data } = await supabase.from('tags').select('*');
    if (data) {
      const map: Record<string, Tag> = {};
      data.forEach((t) => (map[t.id] = t));
      setTagsMap(map);
      // Drop any filter selections whose tag no longer exists (e.g. a tag
      // deleted elsewhere) so it can't linger invisibly in the query.
      setSelectedTagIds((prev) => {
        const pruned = prev.filter((id) => map[id]);
        return pruned.length === prev.length ? prev : pruned;
      });
    }
  }, [supabase]);

  const fetchContacts = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const term = search.trim();

    let contactRows: Contact[];
    let count: number;
    let countIsExact = true;

    if (selectedTagIds.length > 0) {
      // Tag filter active — resolve it server-side (join + distinct +
      // windowed total count + pagination) so a tag covering many
      // contacts can't silently truncate the result or overflow an IN
      // clause. See migration 025_filter_contacts_by_tags.
      const { data, error } = await supabase.rpc('filter_contacts_by_tags', {
        p_tag_ids: selectedTagIds,
        p_search: contactSearchPattern(term),
        p_limit: pageSize,
        p_offset: from,
      });
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      if (error) {
        toast.error(t('toastFailedLoad'));
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as { contact: Contact; total_count: number }[];
      contactRows = rows.map((r) => r.contact);
      count = rows.length > 0 ? Number(rows[0].total_count) : 0;
      countIsExact = rows.length > 0;
    } else {
      let query = supabase
        .from('contacts')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to);

      const searchFilter = contactSearchFilter(term, { includeEmail: true });
      if (searchFilter) query = query.or(searchFilter);

      const { data, count: exactCount, error } = await query;
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      const pageInRange = error
        ? pageAfterRangeError(page, pageSize, error)
        : null;
      if (pageInRange !== null && pageInRange !== page) {
        setPage(pageInRange);
        return;
      }
      if (error) {
        toast.error(t('toastFailedLoad'));
        setLoading(false);
        return;
      }
      contactRows = data ?? [];
      count = exactCount ?? 0;
    }

    setTotalCount(count);

    const boundedPage = pageAfterShrink(page, count, pageSize, countIsExact);
    if (contactRows.length === 0 && boundedPage !== page) {
      setPage(boundedPage);
      return;
    }

    if (contactRows.length === 0) {
      setContacts([]);
      setLoading(false);
      return;
    }

    // Fetch tags for these contacts
    const contactIds = contactRows.map((c) => c.id);
    const { data: contactTags } = await supabase
      .from('contact_tags')
      .select('contact_id, tag_id')
      .in('contact_id', contactIds);
    if (seq !== fetchSeq.current) return; // superseded by a newer fetch

    const tagsByContact: Record<string, string[]> = {};
    contactTags?.forEach((ct) => {
      if (!tagsByContact[ct.contact_id]) tagsByContact[ct.contact_id] = [];
      tagsByContact[ct.contact_id].push(ct.tag_id);
    });

    let assignments: Record<string, string> | null = null;
    if (canAssign && accountId) {
      const deals = await supabase.from('deals').select('contact_id,assigned_to', { count: 'exact' })
        .eq('account_id', accountId).eq('status', 'open').in('contact_id', contactIds);
      if (seq !== fetchSeq.current) return;
      if (!deals.error && deals.data && deals.count === deals.data.length) {
        const employeeIds = [...new Set(deals.data.map(d => d.assigned_to as string | null).filter((id): id is string => !!id))];
        const employees = employeeIds.length ? await supabase.from('profiles').select('id,full_name')
          .eq('account_id', accountId).in('id', employeeIds) : { data: [], error: null };
        if (seq !== fetchSeq.current) return;
        if (!employees.error) assignments = summarizeAssignments(deals.data, employees.data ?? []);
      }
    }
    const enriched: ContactWithTags[] = contactRows.map((c) => ({
      salesAssignment: canAssign ? (assignments ? assignments[c.id] ?? 'No open lead' : 'Unavailable') : undefined,
      ...c,
      tags: (tagsByContact[c.id] ?? [])
        .map((tid) => tagsMap[tid])
        .filter(Boolean),
    }));

    setContacts(enriched);
    setLoading(false);
  }, [supabase, page, pageSize, search, selectedTagIds, tagsMap, t, accountId, canAssign]);

  // Load-once-on-mount-ish data fetches. Each setter inside runs
  // inside an async promise completion (Supabase await), not
  // synchronously in the effect body, so the cascade the lint rule
  // warns about doesn't apply here.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchTags();
  }, [fetchTags]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContacts();
  }, [fetchContacts]);

  function openAddForm() {
    setEditContact(null);
    setEditContactTags([]);
    setFormOpen(true);
  }

  async function openEditForm(contact: Contact) {
    const { data } = await supabase
      .from('contact_tags')
      .select('*')
      .eq('contact_id', contact.id);
    setEditContact(contact);
    setEditContactTags(data ?? []);
    setFormOpen(true);
  }

  function openDetail(contactId: string) {
    setDetailContactId(contactId);
    setDetailOpen(true);
  }

  function confirmDelete(contact: Contact) {
    setDeleteTarget(contact);
    setDeleteConfirmOpen(true);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);

    const { error } = await supabase
      .from('contacts')
      .delete()
      .eq('id', deleteTarget.id);

    if (error) {
      toast.error(t('toastFailedDelete'));
    } else {
      toast.success(t('toastDeleted'));
      removeSelected([deleteTarget.id]);
      fetchContacts();
    }

    setDeleting(false);
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  }

  const visibleCustomers = contacts.filter(c => c.account_id === accountId).map(customerSelectionLabel);
  const selectedOnPage = visibleCustomers.filter(c => selected.has(c.id));
  const allOnPageSelected = visibleCustomers.length > 0 && selectedOnPage.length === visibleCustomers.length;
  const someOnPageSelected = selectedOnPage.length > 0;
  const offPageCount = selected.size - selectedOnPage.length;
  const pageFits = selected.size + visibleCustomers.length - selectedOnPage.length <= CONTACT_SELECTION_LIMIT;

  function toggleSelectAll() {
    if (loading || !accountId) return;
    if (!allOnPageSelected && !pageFits) {
      toast.info(`Select up to ${CONTACT_SELECTION_LIMIT} customers at a time.`);
      return;
    }
    updateSelection(prev => toggleCustomerPage(prev, visibleCustomers));
  }

  function toggleSelect(contact: ContactWithTags) {
    if (loading || contact.account_id !== accountId) return;
    if (!selected.has(contact.id) && selected.size >= CONTACT_SELECTION_LIMIT) {
      toast.info(`Select up to ${CONTACT_SELECTION_LIMIT} customers at a time.`);
      return;
    }
    updateSelection(prev => toggleCustomer(prev, customerSelectionLabel(contact)));
  }

  async function handleBulkDelete() {
    const ids = bulkDeleteIds;
    if (ids.length === 0 || ids.length > 25 || !accountId) return;
    setDeleting(true);

    const { error } = await supabase.from('contacts').delete().eq('account_id', accountId).in('id', ids);

    if (error) {
      toast.error(t('toastBulkFailedDelete'));
    } else {
      toast.success(t('toastBulkDeleted', { count: ids.length }));
      removeSelected(ids);
      fetchContacts();
    }

    setDeleting(false);
    setBulkDeleteOpen(false);
  }

  const totalPages = Math.ceil(totalCount / pageSize);
  const hasNext = page < totalPages - 1;
  const hasPrev = page > 0;

  // Tag filter helpers. Every change resets to page 0 — the result set
  // shrinks/grows so page N may no longer be valid (mirrors the search box).
  const allTags = Object.values(tagsMap).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const hasActiveFilters = search.trim().length > 0 || selectedTagIds.length > 0;

  function toggleTagFilter(tagId: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
    setPage(0);
  }

  function clearTagFilters() {
    setSelectedTagIds([]);
    setPage(0);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {totalCount > 0 ? t('subtitle', { count: totalCount }) : t('subtitleZero')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canEditSettings && (
            <Button
              variant="outline"
              onClick={() => setCustomFieldsOpen(true)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              <SlidersHorizontal className="size-4" />
              {t('customFieldsBtn')}
            </Button>
          )}
          <GatedButton
            variant="outline"
            canAct={canEdit}
            gateReason={tGate('reasons.addOrImportContacts')}
            onClick={() => setImportOpen(true)}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            <Upload className="size-4" />
            {t('importBtn')}
          </GatedButton>
          <GatedButton
            canAct={canEdit}
            gateReason={tGate('reasons.addOrImportContacts')}
            onClick={openAddForm}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <Plus className="size-4" />
            {t('addContactBtn')}
          </GatedButton>
        </div>
      </div>

      {/* Search + tag filter */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                // Reset pagination when the query changes — the result
                // set shrinks/grows, page N may no longer be valid.
                setPage(0);
              }}
              placeholder={t('searchPlaceholder')}
              className="pl-8 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>

          <div className="flex items-center gap-2 sm:ml-auto sm:order-last shrink-0">
            <label htmlFor="contacts-page-size" className="text-sm text-muted-foreground">Contacts per page</label>
            <select id="contacts-page-size" value={pageSize}
              onChange={e => {
                const size = Number(e.target.value);
                if (size === 25 || size === 50 || size === 100) {
                  setPageSize(size);
                  setPage(0);
                }
              }}
              className="h-9 rounded-md border border-border bg-card px-3 text-sm text-foreground">
              {PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
            </select>
          </div>

          <Popover>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  className="border-border text-muted-foreground hover:bg-muted shrink-0"
                />
              }
            >
              <Filter className="size-4" />
              {t('filterByTags')}
              {selectedTagIds.length > 0 && (
                <span className="ml-1 inline-flex items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                  {selectedTagIds.length}
                </span>
              )}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
              <div className="flex items-center justify-between px-3 py-2 border-b border-border">
                <span className="text-sm font-medium text-popover-foreground">
                  {t('filterByTags')}
                </span>
                {selectedTagIds.length > 0 && (
                  <button
                    onClick={clearTagFilters}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    {t('clearAll')}
                  </button>
                )}
              </div>
              {allTags.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted-foreground text-center">
                  {t('noTagsYet')}
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto py-1">
                  {allTags.map((tag) => (
                    <label
                      key={tag.id}
                      className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={selectedTagIds.includes(tag.id)}
                        onCheckedChange={() => toggleTagFilter(tag.id)}
                        aria-label={t('filterByTag', { name: tag.name })}
                      />
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      <span className="text-sm text-popover-foreground truncate">
                        {tag.name}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>
        </div>

        {/* Active tag-filter chips */}
        {selectedTagIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedTagIds.map((id) => {
              const tag = tagsMap[id];
              if (!tag) return null;
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: tag.color + '20',
                    color: tag.color,
                  }}
                >
                  {tag.name}
                  <button
                    onClick={() => toggleTagFilter(id)}
                    aria-label={t('removeTagFilter', { name: tag.name })}
                    className="hover:opacity-70"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
            <button
              onClick={clearTagFilters}
              className="text-xs text-muted-foreground hover:text-foreground px-1"
            >
              {t('clearAll')}
            </button>
          </div>
        )}
      </div>

      {/* Assignment controls remain visible even before the first selection. */}
      {(canAssign || selected.size > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
          <div className="text-sm text-foreground">
            <strong>{selected.size} / {CONTACT_SELECTION_LIMIT} selected</strong>
            {offPageCount > 0 && <span className="ml-2 text-xs text-muted-foreground">({offPageCount} from other pages)</span>}
            {selected.size === 0 && <span className="ml-2 text-muted-foreground">Select customers using the checkboxes.</span>}
            {!allOnPageSelected && !pageFits && <p className="mt-1 text-xs text-muted-foreground">Clear the selection from other pages to select the entire current page, or select individual contacts up to 100.</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={selected.size === 0}
              onClick={() => updateSelection(() => new Map())}
              className="text-muted-foreground hover:text-foreground"
            >
              {t('clearSelection')}
            </Button>
            {canAssign && (
              <Button size="sm" disabled={selected.size === 0 || loading} onClick={() => openAssignment([...selected.values()])}>
                <Users className="size-4" />
                Assign to salesperson
              </Button>
            )}
            {canAssign && <Button variant="outline" size="sm" disabled={loading} onClick={() => setUnassignAllOpen(true)}>
              Unassign all open leads
            </Button>}
            {selectedOnPage.length > 0 && <GatedButton
              variant="destructive"
              size="sm"
              disabled={loading || selectedOnPage.length > 25}
              title={selectedOnPage.length > 25 ? 'Delete up to 25 contacts at a time' : undefined}
              canAct={canEditSettings}
              gateReason={tGate('reasons.deleteContacts')}
              onClick={() => { setBulkDeleteIds(selectedOnPage.map(c => c.id)); setBulkDeleteOpen(true); }}
            >
              <Trash2 className="size-4" />
              Delete on this page ({selectedOnPage.length})
            </GatedButton>}
          </div>
        </div>
      )}

      {/* Table */}
      <div className="rounded-lg border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="sticky left-0 z-10 w-14 min-w-14 bg-background pl-4">
                <ContactCheckbox checked={allOnPageSelected} mixed={!allOnPageSelected && someOnPageSelected}
                  onChange={toggleSelectAll} disabled={loading || visibleCustomers.length === 0 || (!allOnPageSelected && !pageFits)}
                  label={t('selectAllOnPage')} />
              </TableHead>
              <TableHead className="text-muted-foreground">{t('tableColumns.name')}</TableHead>
              <TableHead className="text-muted-foreground">{t('tableColumns.phone')}</TableHead>
              {canAssign && <TableHead className="text-muted-foreground">Salesperson</TableHead>}
              <TableHead className="text-muted-foreground hidden md:table-cell">{t('tableColumns.email')}</TableHead>
              <TableHead className="text-muted-foreground hidden lg:table-cell">{t('tableColumns.company')}</TableHead>
              <TableHead className="text-muted-foreground hidden md:table-cell">{t('tableColumns.tags')}</TableHead>
              <TableHead className="text-muted-foreground hidden lg:table-cell">{t('tableColumns.createdAt')}</TableHead>
              <TableHead className="text-muted-foreground w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow className="border-border">
                <TableCell colSpan={canAssign ? 9 : 8} className="text-center py-12">
                  <div className="flex flex-col items-center gap-2">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <p className="text-sm text-muted-foreground">{t('loading')}</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : contacts.length === 0 ? (
              <TableRow className="border-border">
                <TableCell colSpan={canAssign ? 9 : 8} className="text-center py-12">
                  <div className="flex flex-col items-center gap-2">
                    <Users className="size-8 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">
                      {hasActiveFilters
                        ? t('noContactsMatch')
                        : t('noContactsYet')}
                    </p>
                    {!hasActiveFilters && (
                      <GatedButton
                        canAct={canEdit}
                        gateReason={tGate('reasons.addOrImportContacts')}
                        variant="outline"
                        size="sm"
                        onClick={openAddForm}
                        className="mt-2 border-border text-muted-foreground hover:bg-muted"
                      >
                        <Plus className="size-3.5" />
                        {t('addFirstContact')}
                      </GatedButton>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              contacts.map((contact) => (
                <TableRow
                  key={contact.id}
                  className={selected.has(contact.id) ? 'border-border bg-primary/10 hover:bg-primary/15 cursor-pointer' : 'border-border hover:bg-muted/50 cursor-pointer'}
                  data-state={selected.has(contact.id) ? 'selected' : undefined}
                  onClick={() => openDetail(contact.id)}
                >
                  <TableCell className={selected.has(contact.id) ? 'sticky left-0 z-10 bg-muted pl-4' : 'sticky left-0 z-10 bg-background pl-4'} onClick={(e) => e.stopPropagation()}>
                    <ContactCheckbox checked={selected.has(contact.id)} onChange={() => toggleSelect(contact)}
                      disabled={!accountId || contact.account_id !== accountId} label={t('selectContact', { name: contact.name || contact.phone })} />
                  </TableCell>
                  <TableCell className="text-foreground font-medium">
                    {contact.name || <span className="text-muted-foreground italic">{t('unnamed')}</span>}
                  </TableCell>
                  <TableCell className="text-muted-foreground font-mono text-xs">
                    {contact.phone}
                  </TableCell>
                  {canAssign && <TableCell className="max-w-44 truncate text-sm" title={contact.salesAssignment}>
                    <span className={contact.salesAssignment === 'No open lead' || contact.salesAssignment === 'Unassigned' || contact.salesAssignment === 'Unavailable' ? 'text-muted-foreground' : 'font-medium text-foreground'}>{contact.salesAssignment ?? 'Unavailable'}</span>
                  </TableCell>}
                  <TableCell className="text-muted-foreground hidden md:table-cell text-sm">
                    {contact.email || <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden lg:table-cell text-sm">
                    {contact.company || <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {contact.tags && contact.tags.length > 0 ? (
                        contact.tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag.id}
                            className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: tag.color + '20',
                              color: tag.color,
                            }}
                          >
                            {tag.name}
                          </span>
                        ))
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                      {contact.tags && contact.tags.length > 3 && (
                        <span className="text-[10px] text-muted-foreground">
                          +{contact.tags.length - 3}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs hidden lg:table-cell">
                    {new Date(contact.created_at).toLocaleDateString(locale, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={(e) => e.stopPropagation()}
                          />
                        }
                      >
                        <MoreHorizontal className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="bg-popover border-border"
                      >
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditForm(contact);
                          }}
                          className="text-popover-foreground focus:bg-muted focus:text-foreground"
                        >
                          <Pencil className="size-4" />
                          {t('editAction')}
                        </DropdownMenuItem>
                        {canAssign && (
                          <DropdownMenuItem onClick={e => { e.stopPropagation(); openAssignment([customerSelectionLabel(contact)]); }}>
                            <Users className="size-4" />
                            Assign to salesperson
                          </DropdownMenuItem>
                        )}
                        {canEditSettings && <>
                        <DropdownMenuSeparator className="bg-border" />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            confirmDelete(contact);
                          }}
                        >
                          <Trash2 className="size-4" />
                          {t('deleteAction')}
                        </DropdownMenuItem>
                        </>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            {t('showingPagination', {
              start: page * pageSize + 1,
              end: Math.min((page + 1) * pageSize, totalCount),
              total: totalCount
            })}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              disabled={loading || !hasPrev}
              onClick={() => setPage((p) => p - 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-xs text-muted-foreground px-2">
              {t('pageCount', { page: page + 1, total: totalPages })}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              disabled={loading || !hasNext}
              onClick={() => setPage((p) => p + 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {canAssign && accountId && assignmentCustomers && (
        <AssignSalesDialog customers={assignmentCustomers} accountId={accountId}
          onClose={() => setAssignmentCustomers(null)}
          onAssigned={ids => { removeSelected(ids); void fetchContacts(); }} />
      )}

      <Dialog open={unassignAllOpen} onOpenChange={open => { if (!unassigningRef.current) setUnassignAllOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unassign all open leads?</DialogTitle>
            <DialogDescription>
              This removes every salesperson or owner assignment from all open leads in this workspace, across all contacts and pages. Contacts, lead history, follow-ups and closed deals remain unchanged. Leads will leave employees’ assigned queues.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={unassigning} onClick={() => setUnassignAllOpen(false)}>Cancel</Button>
            <Button variant="destructive" disabled={unassigning} onClick={() => void unassignAllOpenLeads()}>
              {unassigning ? 'Removing assignments…' : 'Unassign all open leads'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Contact Form Dialog */}
      <ContactForm
        open={formOpen}
        onOpenChange={setFormOpen}
        contact={editContact}
        contactTags={editContactTags}
        onSaved={() => {
          fetchContacts();
          fetchTags();
        }}
        onViewExisting={(id) => {
          setFormOpen(false);
          openDetail(id);
        }}
      />

      {/* Contact Detail Sheet */}
      <ContactDetailView
        open={detailOpen}
        onOpenChange={setDetailOpen}
        contactId={detailContactId}
        onUpdated={fetchContacts}
      />

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={fetchContacts}
      />

      {/* Custom Fields Manager (admin+) */}
      {canEditSettings && (
        <CustomFieldsManager
          open={customFieldsOpen}
          onOpenChange={setCustomFieldsOpen}
        />
      )}

      {/* Delete Confirmation */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t('deleteContactTitle')}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('deleteContactDesc', { name: deleteTarget?.name || deleteTarget?.phone || '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setDeleteConfirmOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation */}
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t('deleteBulkTitle')}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('deleteBulkDesc', { count: bulkDeleteIds.length })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setBulkDeleteOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleBulkDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
