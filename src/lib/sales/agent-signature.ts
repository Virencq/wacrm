/** WhatsApp templates must remain as approved. Sign only free-form text. */
export function agentSignature(text: string, name: string | null | undefined, company = "Neway") {
  const label = name
    ?.replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 80);
  if (!label) return text;
  const brand = company.replace(/[\r\n]+/g, " ").trim().slice(0, 80) || "Sales";
  const signature = "Regards,\n" + label + "\n" + brand + " Sales Team";
  return text.trimEnd().endsWith(signature)
    ? text
    : text.trimEnd() + "\n\n" + signature;
}
