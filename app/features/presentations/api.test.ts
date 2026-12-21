import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { aPresentation, WORKSPACE_ID } from "../../../test/fixtures";
import { apiUrl } from "../../../test/msw/handlers";
import { server } from "../../../test/msw/server";
import {
  cancelPresentationJob,
  generatePresentation,
  generatePresentationFromBrief,
  PresentationError,
  stageText,
} from "./api";

const GENERATE = apiUrl("/docs/workspace/:ws/document/:documentId/web-presentations/generate");
const JOB = apiUrl("/docs/workspace/:ws/web-presentation-job/:jobId");
const CANCEL = apiUrl("/docs/workspace/:ws/web-presentation-job/:jobId/cancel");

const job = (status: string, extra: object = {}) => ({
  id: "job-1",
  documentId: "doc-1",
  status,
  ...extra,
});

/** No waiting between the reads, and a clock that moves only when the test says. */
const instant = { sleep: () => Promise.resolve(), now: () => 0 };

/** The backend answers the job reads in this order, the last one again after. */
function jobReads(...answers: (object | number)[]) {
  let read = 0;
  server.use(
    http.get(JOB, () => {
      const answer = answers[Math.min(read++, answers.length - 1)]!;
      return typeof answer === "number"
        ? new HttpResponse("down", { status: answer })
        : HttpResponse.json(answer);
    }),
  );
}

describe("generatePresentation", () => {
  it("starts the job, tells each stage once and answers the published presentation", async () => {
    const deck = aPresentation({ id: "deck", title: "Trip" });
    let body: unknown = null;
    server.use(
      http.post(GENERATE, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(job("queued"), { status: 202 });
      }),
    );
    jobReads(job("planning"), job("planning"), job("writing"), job("done", { presentation: deck }));

    const stages: string[] = [];
    const result = await generatePresentation(WORKSPACE_ID, "doc-1", {
      ...instant,
      folderId: "work",
      onStage: (stage) => stages.push(stage),
    });

    expect(result).toMatchObject({ id: "deck", title: "Trip", url: deck.url });
    expect(stages).toEqual(["queued", "planning", "writing", "done"]);
    expect(body).toEqual({ folderId: "work" });
  });

  it("says why the AI could not make it", async () => {
    server.use(http.post(GENERATE, () => HttpResponse.json(job("queued"), { status: 202 })));
    jobReads(job("failed", { error: "The document is empty." }));

    await expect(generatePresentation(WORKSPACE_ID, "doc-1", instant)).rejects.toThrow(
      "The document is empty.",
    );
  });

  it("asks again after a server error, and gives up after three in a row", async () => {
    server.use(http.post(GENERATE, () => HttpResponse.json(job("queued"), { status: 202 })));
    jobReads(500, 503, job("writing"), 500, 502, 500);

    await expect(generatePresentation(WORKSPACE_ID, "doc-1", instant)).rejects.toThrow(
      "The connection was lost. Please try again.",
    );
  });

  it("is refused for an account that is not premium", async () => {
    server.use(http.post(GENERATE, () => new HttpResponse("Forbidden", { status: 403 })));

    const error = await generatePresentation(WORKSPACE_ID, "doc-1", instant).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(PresentationError);
    expect((error as PresentationError).premiumRequired).toBe(true);
  });

  it("answers the backend's own words when it refuses to start", async () => {
    server.use(
      http.post(GENERATE, () =>
        HttpResponse.json({ error: "You made 10 presentations today." }, { status: 429 }),
      ),
    );

    await expect(generatePresentation(WORKSPACE_ID, "doc-1", instant)).rejects.toThrow(
      "You made 10 presentations today.",
    );
  });

  it("stops following after the time limit", async () => {
    server.use(http.post(GENERATE, () => HttpResponse.json(job("queued"), { status: 202 })));
    jobReads(job("writing"));
    let time = 0;

    await expect(
      generatePresentation(WORKSPACE_ID, "doc-1", {
        sleep: () => Promise.resolve(),
        now: () => (time += 60_000),
        pollLimitMs: 5 * 60_000,
      }),
    ).rejects.toThrow("The presentation is taking too long.");
  });
});

describe("cancelling a presentation job", () => {
  it("asks the backend to stop the job and answers it as it is then", async () => {
    let stopped: unknown = null;
    server.use(
      http.post(CANCEL, ({ params }) => {
        stopped = params.jobId;
        return HttpResponse.json(job("failed", { error: "The presentation was cancelled." }));
      }),
    );

    const answer = await cancelPresentationJob(WORKSPACE_ID, "job-1");

    expect(stopped).toBe("job-1");
    expect(answer.status).toBe("failed");
  });

  it("tells the job once the backend took it", async () => {
    server.use(http.post(GENERATE, () => HttpResponse.json(job("queued"), { status: 202 })));
    jobReads(job("done", { presentation: aPresentation() }));

    const started: string[] = [];
    await generatePresentation(WORKSPACE_ID, "doc-1", {
      ...instant,
      onStarted: (id) => started.push(id),
    });

    expect(started).toEqual(["job-1"]);
  });

  it("still learns the job when cancelled while the start request is on its way", async () => {
    const controller = new AbortController();
    server.use(
      http.post(GENERATE, () => {
        // Cancelled while the backend takes the job.
        controller.abort();
        return HttpResponse.json(job("queued"), { status: 202 });
      }),
    );

    const started: string[] = [];
    await expect(
      generatePresentation(WORKSPACE_ID, "doc-1", {
        ...instant,
        signal: controller.signal,
        onStarted: (id) => started.push(id),
      }),
    ).rejects.toThrow();

    expect(started).toEqual(["job-1"]);
  });
});

describe("stageText", () => {
  it("says each stage as the other apps do", () => {
    expect(stageText("planning")).toBe("Planning the presentation…");
    expect(stageText("fixing")).toBe("Fixing what didn't look right…");
    expect(stageText("something new")).toBe("Working…");
  });
});

describe("generatePresentationFromBrief", () => {
  const BRIEF = apiUrl("/docs/workspace/:ws/web-presentations/generate");

  it("sends the title, brief and folder, then follows the job", async () => {
    const deck = aPresentation({ id: "deck", title: "Pitch" });
    let body: unknown = null;
    server.use(
      http.post(BRIEF, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(job("queued", { documentId: "" }), { status: 202 });
      }),
    );
    jobReads(job("writing"), job("done", { presentation: deck }));
    const stages: string[] = [];

    const made = await generatePresentationFromBrief(
      WORKSPACE_ID,
      { title: "Pitch", brief: "A short pitch.", folderId: "f1" },
      { ...instant, onStage: (stage) => stages.push(stage) },
    );

    expect(made).toEqual(deck);
    expect(body).toEqual({ title: "Pitch", brief: "A short pitch.", folderId: "f1" });
    expect(stages).toEqual(["queued", "writing", "done"]);
  });

  it("answers the backend's reason when the job can't start", async () => {
    server.use(
      http.post(BRIEF, () =>
        HttpResponse.json({ error: "Too many presentations today" }, { status: 429 }),
      ),
    );

    await expect(
      generatePresentationFromBrief(WORKSPACE_ID, { title: "Pitch", brief: "A pitch" }, instant),
    ).rejects.toThrow("Too many presentations today");
  });
});
