// 从 RTCPeerConnection.getStats() 里找出实际选中的候选对，并给出人类可读的链路说明。
// 纯函数，不依赖浏览器，便于单元测试。
function selectedStats(reports) {
  // RTCStatsReport iterates [id, report] entries. Arrays also implement values().
  const list = Array.from(reports?.values?.() ?? reports ?? []);
  const byId = new Map(list.map((r) => [r.id, r]));
  let pair = null;
  for (const report of list) {
    if (report.type === 'transport' && report.selectedCandidatePairId && byId.has(report.selectedCandidatePairId)) {
      const candidate = byId.get(report.selectedCandidatePairId);
      if (candidate.type === 'candidate-pair') {
        pair = candidate;
        break;
      }
    }
  }
  if (!pair) {
    const succeeded = list.filter((r) => r.type === 'candidate-pair' && r.state === 'succeeded');
    pair = succeeded.find((r) => r.selected) || succeeded.find((r) => r.nominated) || (succeeded.length === 1 ? succeeded[0] : null);
  }
  return {pair, byId};
}

export function roundTripMs(reports) {
  const seconds = selectedStats(reports).pair?.currentRoundTripTime;
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : null;
}

export function pickSelectedPair(reports) {
  const {pair, byId} = selectedStats(reports);
  if (!pair) return null;
  const local = byId.get(pair.localCandidateId);
  const remote = byId.get(pair.remoteCandidateId);
  return {
    localCandidateType: local?.candidateType || pair.localCandidateType || '',
    remoteCandidateType: remote?.candidateType || pair.remoteCandidateType || '',
  };
}

export function pathLabel(pair) {
  if (!pair) return '';
  const types = [pair.localCandidateType, pair.remoteCandidateType].filter(Boolean);
  if (types.includes('relay')) return '服务器中继';
  if (types.length < 2) return types.length ? 'P2P 直连' : '';
  if (types.every((type) => type === 'host')) return 'P2P 直连 · 同一局域网';
  if (types.some((type) => type === 'srflx' || type === 'prflx')) return 'P2P 直连 · NAT 穿透';
  return 'P2P 直连';
}

// Keep WebRTC's congestion controller active underneath the application ceiling.
export class VideoBudget {
  limited = false;
  streak = 0;
  sample(ms, loss) {
    const congested = ms >= 420 || loss >= .08;
    const clear = (ms != null || loss != null) && (ms ?? 0) < 240 && (loss ?? 0) < .03;
    this.streak = (this.limited ? clear : congested) ? this.streak + 1 : 0;
    if (this.streak >= (this.limited ? 4 : 2)) {
      this.limited = !this.limited;
      this.streak = 0;
    }
    return this.limited;
  }
}
