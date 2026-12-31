export type RefundMethod = 'cash' | 'bank_qr' | 'reduce_debt' | 'exchange_offset';

/** Exchange credit is applied to the replacement invoice, never paid out here. */
export function calculateReturnSettlement(value: number, debt: number, method: RefundMethod) {
  const debtReduced = method === 'reduce_debt' ? Math.min(value, Math.max(0, debt)) : 0;
  const cashOrBankRefund = method === 'exchange_offset' ? 0 : value - debtReduced;
  return { debtReduced, cashOrBankRefund };
}
