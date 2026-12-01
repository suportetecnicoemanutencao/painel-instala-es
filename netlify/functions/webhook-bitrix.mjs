// Webhook de SAÍDA do Bitrix (evento ONCRMDEALUPDATE) — corpo x-www-form-urlencoded
import { processarNegocio, db } from '../lib/core.mjs';

export default async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  const p = new URLSearchParams(await req.text());
  const token = p.get('auth[application_token]');
  if (process.env.BITRIX_OUTBOUND_TOKEN && token !== process.env.BITRIX_OUTBOUND_TOKEN) return new Response('token', { status: 403 });
  const id = p.get('data[FIELDS][ID]');
  if (id) {
    try { await processarNegocio(id, 'Webhook Bitrix'); }
    catch (e) { await db.log('erro', `Negócio ${id}: ${e.message}`); }
  }
  return new Response('ok');
};

export const config = { path: '/webhook/bitrix' };
