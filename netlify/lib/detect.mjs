// Detecta "instalação" em comentários de pedido do Bitrix e extrai dados úteis.
// Aceita: "Instalação: R$ 550,00" (valor > 0), "Instalação inclusa/incluída", "Instalação cortesia/grátis/gratuita/sem custo".
function limpar(txt = '') {
  return String(txt)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[\/?(b|i|u|s|color|size|font|url|p|quote|code|list|\*)[^\]]*\]/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ');
}

function paraNumero(v) {
  if (!v) return 0;
  const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

// Comentários gerados pelo próprio painel não contam como pedido
const DO_PAINEL = /Painel de Instala[çc][õo]es|O\.S\. Infraspeak|Instala[çc][ãa]o (agendada|reagendada|finalizada)/i;

const INST = 'instala[çc](?:[ãa]o|[õo]es)';
const RE_VALOR = new RegExp(`${INST}\\b[^\\n]{0,30}?R\\$\\s*([\\d.]+(?:,\\d{1,2})?)`, 'i');
const RE_CORTESIA = new RegExp(`${INST}\\b[^\\n]{0,30}?(?:cortesia|gr[áa]tis|gratuita|sem\\s+custo)|cortesia[^\\n]{0,15}${INST}`, 'i');
const RE_INCLUSA = new RegExp(`${INST}\\s*:?\\s*[-–]?\\s*(?:j[áa]\\s+)?inclu(?:sa|[íi]da|so|[íi]do)`, 'i');

function detectarInstalacao(texto) {
  const t = limpar(texto);
  if (DO_PAINEL.test(t)) return null;
  const valor = t.match(RE_VALOR);
  const valorNum = valor ? paraNumero(valor[1]) : 0;
  let tipoInstalacao = null;
  if (valorNum > 0) tipoInstalacao = 'valor';
  else if (RE_CORTESIA.test(t)) tipoInstalacao = 'cortesia';
  else if (RE_INCLUSA.test(t)) tipoInstalacao = 'inclusa';
  if (!tipoInstalacao) return null;

  const pega = (re) => (t.match(re) || [])[1]?.trim() || '';
  const itens = t.split('\n').map(l => l.trim()).filter(l => /^[-•*]\s+/.test(l)).map(l => l.replace(/^[-•*]\s+/, ''));
  return {
    tipoInstalacao,
    valorInstalacao: tipoInstalacao === 'valor' ? valorNum : 0,
    inclusa: tipoInstalacao === 'inclusa',
    vendedor: pega(/vendedor(?:\/representante)?\s*:\s*([^\n]+)/i),
    indicador: pega(/indicador\s*:\s*([^\n]+)/i),
    itens,
    texto: t.trim()
  };
}

export const rotuloInstalacao = (d) =>
  d.tipoInstalacao === 'cortesia' ? 'cortesia'
  : d.tipoInstalacao === 'inclusa' || (!d.valorInstalacao && d.inclusa) ? 'inclusa'
  : 'R$ ' + Number(d.valorInstalacao).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export { detectarInstalacao, limpar };
