// What a finished fight pays in Cage Cash (spec 5.3), with nothing of the page in it so it runs in plain Node.
//
//   const answer = await payFight(service.wallet, { matchId, mode: 'offline', result, corner: 0 });
//
// The outcome comes from the fight's result the same way the record's does (records.js outcomeFor), so the record and the
// wallet can never disagree about who won. The request id is the match id: a result that is told twice, or by two tabs
// of one browser, pays once, and a no-contest pays nothing. The amount is the service's (a screen never sends one).
// Resolves to the service's answer, or null when nothing was asked; never rejects.

import { outcomeFor } from '../services/records.js';
import { rewardReason } from '../services/catalog.js';

/**
 * @param {import('../services/contract.js').WalletApi|null|undefined} wallet  null or missing: there is nothing to pay into
 * @param {{ matchId: string, mode: 'offline'|'private'|'casual'|'ranked', result: object|null, corner?: 0|1|'red'|'blue' }} fight
 * @returns {Promise<import('../services/contract.js').Result|null>}
 */
export async function payFight(wallet, { matchId, mode, result, corner = 0 }) {
  const reason = rewardReason(outcomeFor(result, corner));
  if (!wallet || !reason || typeof matchId !== 'string' || matchId === '') return null;
  try {
    return await wallet.earn({ requestId: matchId, reason, matchId, mode });
  } catch (error) {
    return { ok: false, error: { code: 'TIMEOUT', message: String(error?.message ?? error) } };
  }
}
