// Função agendada (a cada 10 min): varre negócios recentes (venda/aluguel) no Bitrix e confere O.S. abertas no Infraspeak (se houver token).
import { sincronizar, aplicarStatusOS, infra, db } from '../lib/core.mjs';

export default async () => {
  const t0 = Date.now();
  try {
    if (process.env.BITRIX_WEBHOOK_URL) {
      const r = await sincronizar('Varredura automática', 18000);
      if (r.novos || r.pendentes) await db.log('sync', `Varredura: ${r.verificados} negócios recentes • ${r.novos} novo(s) com instalação • ${r.pendentes} pendente(s)`);
    }
    if (process.env.INFRASPEAK_TOKEN) {
      for (const inst of await db.abertasComOS()) {
        if (Date.now() - t0 > 25000) break;
        try { await aplicarStatusOS(await infra.consultarOS(inst.os.numero), 'Checagem automática Infraspeak'); } catch { /* webhook é o principal */ }
      }
    }
  } catch (e) { await db.log('erro', 'Varredura: ' + e.message); }
  return new Response('ok');
};

export const config = { schedule: '*/10 * * * *' };
