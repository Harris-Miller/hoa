/** ACP status → Trace line state; `completed`, `cancelled` and an absent status show no state. */
export const traceStatus = (status: string | undefined): 'error' | 'pending' | 'running' | undefined => {
  switch (status) {
    case 'failed':
      return 'error';
    case 'in_progress':
      return 'running';
    case 'pending':
      return 'pending';
    default:
      return undefined;
  }
};
