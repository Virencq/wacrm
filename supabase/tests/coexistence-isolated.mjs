import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const db = new PGlite()
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
create table auth.users(id uuid primary key); create table accounts(id uuid primary key);
create table whatsapp_config(id uuid primary key default gen_random_uuid(), account_id uuid unique references accounts(id), user_id uuid references auth.users(id), phone_number_id text not null unique, waba_id text, access_token text not null, verify_token text, status text, connected_at timestamptz, registered_at timestamptz, subscribed_apps_at timestamptz);
create table conversations(id uuid primary key default gen_random_uuid(),last_inbound_at timestamptz,last_reply_at timestamptz);
create table messages(id uuid primary key default gen_random_uuid(),conversation_id uuid references conversations(id),sender_type text,status text,ai_generated boolean default false,created_at timestamptz);
create function track_conversation_message_times() returns trigger language plpgsql security definer as $$begin return null;end$$;
create trigger track_conversation_message_times after insert or update on messages for each row execute function track_conversation_message_times();
grant select,insert,update,delete on whatsapp_config to service_role;
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
insert into accounts values ('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');`)
const sql = await readFile(new URL('../migrations/098_whatsapp_coexistence.sql', import.meta.url),'utf8'); await db.exec(sql); await db.exec(sql)
const user='00000000-0000-0000-0000-000000000001',account='10000000-0000-0000-0000-000000000001',other='10000000-0000-0000-0000-000000000002'
const make = async (a,phone) => (await db.query(`insert into whatsapp_coexistence_sessions(account_id,user_id,status,phone_number_id,waba_id,encrypted_token) values($1,$2,'activating',$3,'234','encrypted') returning id`,[a,user,phone])).rows[0].id
const sid=await make(account,'123');
await assert.rejects(db.query('select activate_whatsapp_coexistence($1,$2,$3,$4)',[sid,other,user,'encrypted-verify']));
await db.exec('set role authenticated'); await assert.rejects(db.query('select * from whatsapp_coexistence_sessions')); await assert.rejects(db.query('select activate_whatsapp_coexistence($1,$2,$3,$4)',[sid,account,user,'encrypted-verify'])); await db.exec('reset role');
await db.exec('set role service_role'); await db.query('select activate_whatsapp_coexistence($1,$2,$3,$4)',[sid,account,user,'encrypted-verify']); await db.exec('reset role');
assert.equal((await db.query('select coexistence from whatsapp_config')).rows[0].coexistence,true); assert.equal((await db.query('select * from whatsapp_coexistence_sessions')).rows.length,0);
const second=await make(account,'124'); await assert.rejects(db.query('select activate_whatsapp_coexistence($1,$2,$3,$4)',[second,account,user,'encrypted-verify']));
const third=await make(other,'123'); await assert.rejects(db.query('select activate_whatsapp_coexistence($1,$2,$3,$4)',[third,other,user,'encrypted-verify']));
assert.equal((await db.query('select phone_number_id from whatsapp_config')).rows[0].phone_number_id,'123');
const conv=(await db.query('insert into conversations default values returning id')).rows[0].id;
await db.query(`insert into messages(conversation_id,sender_type,status,created_at,coexistence_source) values($1,'customer','delivered',now(),'history')`,[conv]); assert.equal((await db.query('select last_inbound_at from conversations')).rows[0].last_inbound_at,null);
await db.query(`insert into messages(conversation_id,sender_type,status,created_at,coexistence_source) values($1,'agent','delivered',now(),'phone_echo')`,[conv]); let row=(await db.query('select * from conversations')).rows[0]; assert.equal(row.last_inbound_at,null);assert.ok(row.last_reply_at);
await db.query(`insert into messages(conversation_id,sender_type,status,created_at) values($1,'customer','delivered',now())`,[conv]);assert.ok((await db.query('select last_inbound_at from conversations')).rows[0].last_inbound_at);
console.log('PASS: migration repeat, session isolation, RLS and function grants, activation and unique constraints, history vs real service window, phone echo.');await db.close()
