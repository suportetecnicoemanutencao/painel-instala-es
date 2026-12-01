// Webhook do Infraspeak (FAILURE_CLOSED / FAILURE_STARTED ...)
import { aplicarStatusOS, infra, db } from '../lib/core.mjs';

export default async (req) => {
  const url = new URL(req.url);
  if (!process.env.INFRASPEAK_WEBHOOK_KEY || url.searchParams.get('key') !== process.env.INFRASPEAK_WEBHOOK_KEY)
    return new Response('chave inválida', { status: 403 });
  const raw = Buffer.from(await req.arrayBuffer());
  if (!infra.assinaturaValida(raw, req.headers.get('x-hook-secret'))) {
    await db.log('infraspeak', 'Assinatura inválida recebida');
    return new Response('assinatura', { status: 401 });
  }
  try {
    const info = infra.lerPayload(JSON.parse(raw.toString('utf8') || '{}'), req.headers.get('x-is-topic'));
    await db.log('infraspeak', `${info.evento || 'evento'} • O.S. ${info.ids.join('/')} • ${info.estado || '-'}`);
    await aplicarStatusOS(info, 'Webhook Infraspeak');
  } catch (e) { await db.log('erro', 'Webhook Infraspeak: ' + e.message); }
  return new Response('ok');
};

export const config = { path: '/webhook/infraspeak' };
