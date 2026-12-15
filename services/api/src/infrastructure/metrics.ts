interface MetricsState {
  httpRequestsTotal: number;
  httpErrorsTotal: number;
  authFailuresTotal: number;
  unauthorizedSalaryAttempts: number;
  payrollRunsTotal: number;
  payrollDuplicateBlocks: number;
  aiRequestsTotal: number;
  aiErrorsTotal: number;
  aiFallbackTotal: number;
  aiTotalLatencyMs: number;
  aiTokensUsedTotal: number;
  ragRetrievalsTotal: number;
  agentExecutionsTotal: number;
  agentToolCallsTotal: number;
  agentApprovalsPending: number;
  jobsEnqueuedTotal: number;
  jobsFailedTotal: number;
}

class MetricsRegistry {
  private state: MetricsState = {
    httpRequestsTotal: 0,
    httpErrorsTotal: 0,
    authFailuresTotal: 0,
    unauthorizedSalaryAttempts: 0,
    payrollRunsTotal: 0,
    payrollDuplicateBlocks: 0,
    aiRequestsTotal: 0,
    aiErrorsTotal: 0,
    aiFallbackTotal: 0,
    aiTotalLatencyMs: 0,
    aiTokensUsedTotal: 0,
    ragRetrievalsTotal: 0,
    agentExecutionsTotal: 0,
    agentToolCallsTotal: 0,
    agentApprovalsPending: 0,
    jobsEnqueuedTotal: 0,
    jobsFailedTotal: 0,
  };

  inc(key: keyof MetricsState, amount = 1) {
    this.state[key] += amount;
  }

  getSnapshot() {
    const avgAiLatencyMs =
      this.state.aiRequestsTotal > 0
        ? Math.round(this.state.aiTotalLatencyMs / this.state.aiRequestsTotal)
        : 0;
    return {
      ...this.state,
      aiAvgLatencyMs: avgAiLatencyMs,
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  toPrometheusText(): string {
    const snap = this.getSnapshot();
    return Object.entries(snap)
      .map(([k, v]) => `peoplecore_${k.replace(/([A-Z])/g, '_$1').toLowerCase()} ${v}`)
      .join('\n') + '\n';
  }
}

export const metrics = new MetricsRegistry();
