import type {
  PickVideosResult,
  ShrinkVideoArgs,
  ShrinkVideoResult,
  VideoProgress,
} from "@justus/core";

/** What the page asks the worker. */
export interface EncoderCalls {
  pick: { args: File[]; result: PickVideosResult };
  shrink: { args: ShrinkVideoArgs; result: ShrinkVideoResult };
  cancel: { args: string; result: void };
  release: { args: string; result: void };
}

export type EncoderCallName = keyof EncoderCalls;

export type WorkerRequest = {
  [Name in EncoderCallName]: { callId: number; name: Name; args: EncoderCalls[Name]["args"] };
}[EncoderCallName];

export type WorkerReply =
  | { callId: number; result: EncoderCalls[EncoderCallName]["result"] }
  | { callId: number; crash: string }
  | { progress: VideoProgress };
