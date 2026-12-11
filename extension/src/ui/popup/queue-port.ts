/**
 * Name of the runtime port the popup opens to receive live queue views.
 * The background pushes one view on connect and one per queue mutation
 * (entrypoints/background/index.ts), so the popup never polls.
 */
export const QUEUE_PORT_NAME = 'cqd-queue';

export type QueueViewRow = {
  requestId: string;
  queued: boolean;
  filename: string;
  ext?: string;
};

export type QueueView = {
  ok: boolean;
  paused: boolean;
  rows: QueueViewRow[];
};
