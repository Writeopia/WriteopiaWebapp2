import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, X } from "lucide-react";
import { type FormEvent, useState } from "react";

import { t } from "~/core/i18n";
import { Button, Dialog, showToast, Spinner, TextField } from "~/core/ui";
import { copyLink } from "~/features/menu/actions";

import type { ItemAccess } from "./api";

/** An item that can be shared, with the requests of its type. */
export type ShareTarget = {
  type: string;
  id: string;
  title: string;
  load: (signal: AbortSignal) => Promise<ItemAccess>;
  /** Shares it with the person of this email, who gets an invitation. */
  share: (email: string) => Promise<ItemAccess>;
  remove: (accessId: string) => Promise<ItemAccess>;
  setPublic: (isPublic: boolean) => Promise<unknown>;
};

/** Who can open an item: the workspace or anyone with the link, and people outside, by email. */
export function ShareDialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const key = ["itemAccess", target.type, target.id];
  const access = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => target.load(signal),
    staleTime: 0,
    retry: false,
  });
  const keep = (next: ItemAccess) => queryClient.setQueryData(key, next);

  const share = useMutation({
    mutationFn: (address: string) => target.share(address),
    onSuccess: (next, address) => {
      keep(next);
      setEmail("");
      showToast(t("shareInvited", { email: address }), { kind: "success" });
    },
  });
  const remove = useMutation({ mutationFn: target.remove, onSuccess: keep });
  const visibility = useMutation({
    mutationFn: target.setPublic,
    // Also after a failure: the choice shown is always the backend's.
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (email.trim() !== "" && !share.isPending) share.mutate(email.trim());
  };
  const isPublic = access.data?.visibility === "public";
  const changeFailed = remove.isError || visibility.isError;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("shareTitle", { title: target.title })}
      actions={
        <>
          {access.data && (
            <Button variant="secondary" onClick={() => copyLink(access.data.link)}>
              <Copy size={14} aria-hidden />
              {t("presentationCopyLink")}
            </Button>
          )}
          <Button onClick={onClose}>{t("presentationDone")}</Button>
        </>
      }
    >
      {access.isPending && <Spinner />}
      {access.isError && (
        <div className="flex flex-col items-start gap-2 text-sm">
          <p role="alert" className="text-error">
            {t("shareLoadFailed")}
          </p>
          <Button variant="secondary" onClick={() => void access.refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {access.data && (
        <div className="flex flex-col gap-5 text-sm">
          <fieldset className="flex flex-col gap-2" disabled={visibility.isPending}>
            <legend className="mb-2 font-medium">{t("shareWhoCanOpen")}</legend>
            {[false, true].map((option) => (
              <label key={String(option)} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="visibility"
                  className="mt-1"
                  checked={isPublic === option}
                  onChange={() => visibility.mutate(option)}
                />
                <span className="flex flex-col">
                  {t(option ? "shareAnyone" : "shareWorkspace")}
                  <span className="text-text-lighter">
                    {t(option ? "shareAnyoneHint" : "shareWorkspaceHint")}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>

          <form onSubmit={submit} className="flex items-start gap-2" noValidate>
            <TextField
              className="flex-1"
              label={t("sharePeople")}
              type="email"
              autoComplete="off"
              placeholder={t("shareEmailPlaceholder")}
              value={email}
              error={share.isError ? messageOf(share.error) : undefined}
              hint={t("sharePeopleHint")}
              onChange={(event) => {
                setEmail(event.target.value);
                share.reset();
              }}
            />
            <Button
              type="submit"
              className="mt-6"
              loading={share.isPending}
              disabled={email.trim() === ""}
            >
              {t("shareInvite")}
            </Button>
          </form>

          {access.data.people.length > 0 && (
            <ul aria-label={t("sharePeople")} className="flex max-h-48 flex-col overflow-y-auto">
              {access.data.people.map((person) => (
                <li key={person.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{person.email}</span>
                  <span className="text-text-lighter">{t("shareCanView")}</span>
                  <Button
                    variant="ghost"
                    aria-label={t("shareRemove", { email: person.email })}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(person.id)}
                  >
                    <X size={14} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {changeFailed && (
            <p role="alert" className="text-error">
              {t("shareChangeFailed")}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== "" ? error.message : t("shareChangeFailed");
}
