import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { paths } from "~/features/auth/session";

import { server } from "../../test/msw/server";
import BackToApp from "./back-to-app";

function renderAt(path: string) {
  const Stub = createRoutesStub([{ path: paths.backToApp, Component: BackToApp }]);
  return render(<Stub initialEntries={[path]} />);
}

describe("back to app", () => {
  it("thanks for the payment and sends the person back to the app", () => {
    renderAt(`${paths.backToApp}?checkout=success`);

    expect(screen.getByRole("heading", { name: "Payment received" })).toBeInTheDocument();
    expect(screen.getByText(/Go back to the Writeopia app/)).toBeInTheDocument();
  });

  it("says nothing was charged when the payment was cancelled", () => {
    renderAt(`${paths.backToApp}?checkout=cancel`);

    expect(screen.getByRole("heading", { name: "Payment cancelled" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing was charged/)).toBeInTheDocument();
  });

  it("needs no session: it asks the backend nothing", () => {
    let requests = 0;
    server.use(
      http.all("*", () => {
        requests++;
        return HttpResponse.json({}, { status: 401 });
      }),
    );

    renderAt(`${paths.backToApp}?checkout=success`);

    expect(screen.getByRole("heading", { name: "Payment received" })).toBeInTheDocument();
    expect(requests).toBe(0);
  });
});
