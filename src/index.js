require('dotenv').config();

const { createClient } = require('@supabase/supabase-js');
const { formatPedido } = require('./formatPedido');
const { printRaw } = require('./printer');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PRINTER_NAME = process.env.PRINTER_NAME;
const INTERVALO_BUSCA_MS = Number(process.env.INTERVALO_BUSCA_MS || 3000);
const LOJA_NOME = process.env.LOJA_NOME || 'GARDENS LANCHES';

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !PRINTER_NAME) {
  console.error('Erro: configure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e PRINTER_NAME no .env');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

let isRunning = false;

function groupItemsByPedidoAndBatch(items) {
  const groups = new Map();

  for (const item of items) {
    const key = `${item.pedido_id}-${item.batch_number || 1}`;

    if (!groups.has(key)) {
      groups.set(key, {
        pedidoId: item.pedido_id,
        batchNumber: Number(item.batch_number || 1),
        itens: [],
      });
    }

    groups.get(key).itens.push(item);
  }

  return Array.from(groups.values());
}

async function buscarItensPendentes() {
  const { data, error } = await supabase
    .from('pedido_itens')
    .select('*')
    .eq('impresso', false)
    .order('pedido_id', { ascending: true })
    .order('batch_number', { ascending: true })
    .limit(100);

  if (error) throw error;

  return data || [];
}

async function buscarPedidosPorIds(ids) {
  if (!ids.length) return new Map();

  const { data, error } = await supabase
    .from('pedidos')
    .select('*, mesas(numero, nome, garcom_nome)')
    .in('id', ids);

  if (error) throw error;

  const map = new Map();

  for (const pedido of data || []) {
    map.set(Number(pedido.id), pedido);
  }

  return map;
}

async function marcarItensComoImpressos(itemIds) {
  if (!itemIds.length) return;

  const { error } = await supabase
    .from('pedido_itens')
    .update({
      impresso: true,
      impresso_em: new Date().toISOString(),
      print_error: null,
    })
    .in('id', itemIds);

  if (error) throw error;
}

async function marcarPedidoComoImpressoSeFinalizado(pedidoId) {
  const { data: pendentes, error: pendingError } = await supabase
    .from('pedido_itens')
    .select('id')
    .eq('pedido_id', pedidoId)
    .eq('impresso', false)
    .limit(1);

  if (pendingError) throw pendingError;

  if ((pendentes || []).length === 0) {
    const { error } = await supabase
      .from('pedidos')
      .update({
        impresso: true,
        impresso_em: new Date().toISOString(),
        print_error: null,
      })
      .eq('id', pedidoId);

    if (error) throw error;
  }
}

async function registrarErroPedido(pedidoId, errorMessage) {
  const { data: pedidoAtual } = await supabase
    .from('pedidos')
    .select('print_tentativas')
    .eq('id', pedidoId)
    .maybeSingle();

  const tentativas = Number(pedidoAtual?.print_tentativas || 0) + 1;

  await supabase
    .from('pedidos')
    .update({
      print_error: String(errorMessage || 'Erro desconhecido').slice(0, 500),
      print_tentativas: tentativas,
    })
    .eq('id', pedidoId);
}

async function processarFila() {
  if (isRunning) return;

  isRunning = true;

  try {
    const itensPendentes = await buscarItensPendentes();

    if (itensPendentes.length === 0) {
      return;
    }

    const grupos = groupItemsByPedidoAndBatch(itensPendentes);
    const pedidoIds = [...new Set(grupos.map((grupo) => Number(grupo.pedidoId)))];
    const pedidosMap = await buscarPedidosPorIds(pedidoIds);

    for (const grupo of grupos) {
      const pedido = pedidosMap.get(Number(grupo.pedidoId));

      if (!pedido) {
        console.log(`Pedido ${grupo.pedidoId} não encontrado. Ignorando.`);
        continue;
      }

      try {
        console.log(
          `Imprimindo pedido #${pedido.id}, lote ${grupo.batchNumber}, ${grupo.itens.length} item(ns)...`
        );

        const cupom = formatPedido({
          pedido,
          itens: grupo.itens,
          lojaNome: LOJA_NOME,
        });

        await printRaw(cupom, PRINTER_NAME);

        const itemIds = grupo.itens.map((item) => item.id);

        await marcarItensComoImpressos(itemIds);
        await marcarPedidoComoImpressoSeFinalizado(pedido.id);

        console.log(`Pedido #${pedido.id}, lote ${grupo.batchNumber}, impresso com sucesso.`);
      } catch (error) {
        console.error(`Erro ao imprimir pedido #${pedido.id}:`, error.message);
        await registrarErroPedido(pedido.id, error.message);
      }
    }
  } catch (error) {
    console.error('Erro geral no agente:', error.message);
  } finally {
    isRunning = false;
  }
}

console.log('===================================');
console.log(' Gardens Print Agent iniciado');
console.log(` Impressora: ${PRINTER_NAME}`);
console.log(` Intervalo: ${INTERVALO_BUSCA_MS}ms`);
console.log(' Modo: RAW ESC/POS');
console.log('===================================');

processarFila();
setInterval(processarFila, INTERVALO_BUSCA_MS);