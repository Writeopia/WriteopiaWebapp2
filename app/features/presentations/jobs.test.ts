import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WORKSPACE_ID } from "../../../test/fixtures";
import { apiUrl } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import { stageText } from "./api";
import { usePresentationJobs } from "./jobs";

const GENERATE = apiUrl("/docs/workspace/:ws/document/:documentId/web-presentations/generate");
const JOB = apiUrl("/docs/workspace/:ws/web-presentation-job/:jobId");
const CANCEL = apiUrl("/docs/workspace/:ws/web-presentation-job/:jobId/cancel");

const job = (status: string) => ({ id: "job-1", documentId: "doc-1", status });

/** The backend: [release] lets it answer the start request; cancels are recorded. */
function backend({ release = Promise.resolve() } = {}) {
  const cancelled: string[] = [];
  server.use(
    http.post(GENERATE, async () => {
      await release;
      return HttpResponse.json(job("queued"), { status: 202 });
    }),
    http.get(JOB, () => HttpResponse.json(job("writing"))),
    http.post(CANCEL, ({ params }) => {
      cancelled.push(String(params.jobId));
      return HttpResponse.json(job("failed"));
    }),
  );
  return cancelled;
}

const start = () =>
  usePresentationJobs.getState().start({
    workspaceId: WORKSPACE_ID,
    documentId: "doc-1",
    saveFirst: () => Promise.resolve(true),
  });

describe("cancelling the making of a presentation", () => {
  afterEach(() => usePresentationJobs.getState().cancel("doc-1"));

  it("stops the job on the backend, not only the following", async () => {
    const cancelled = backend();
    start();
    // Following: the job was taken.
    await vi.waitFor(() =>
      expect(usePresentationJobs.getState().jobs["doc-1"]).toEqual({
        kind: "running",
        stage: stageText("queued"),
      }),
    );

    usePresentationJobs.getState().cancel("doc-1");

    expect(usePresentationJobs.getState().jobs["doc-1"]).toBeUndefined();
    await vi.waitFor(() => expect(cancelled).toEqual(["job-1"]));
  });

  it("stops the job a start request still on its way takes", async () => {
    let answer = () => undefined as void;
    const cancelled = backend({ release: new Promise<void>((resolve) => (answer = resolve)) });
    start();
    await vi.waitFor(() =>
      expect(usePresentationJobs.getState().jobs["doc-1"]?.kind).toBe("running"),
    );

    usePresentationJobs.getState().cancel("doc-1");
    answer();

    await vi.waitFor(() => expect(cancelled).toEqual(["job-1"]));
    expect(usePresentationJobs.getState().jobs["doc-1"]).toBeUndefined();
  });
});
