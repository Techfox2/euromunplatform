"use client";

import { useActionState } from "react";
import { saveAnnouncement, type AnnouncementState } from "@/app/announcements/actions";
import { Button, Field, FormMessage, Input, Select, Textarea } from "@/components/ui";

export type AudienceOption = { value: string; label: string };

export function AnnouncementForm({
  audiences,
  announcement,
  defaultAudience,
}: {
  audiences: AudienceOption[];
  announcement?: { id: string; title: string; body: string; audience: string };
  defaultAudience?: string;
}) {
  const [state, action, pending] = useActionState<AnnouncementState, FormData>(saveAnnouncement, {});
  const key = announcement?.id ?? "new";

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={announcement?.id ?? ""} />
      <Field label="Title" htmlFor={`${key}-title`}>
        <Input id={`${key}-title`} name="title" defaultValue={announcement?.title} required maxLength={160} />
      </Field>
      <Field label="Message" htmlFor={`${key}-body`}>
        <Textarea id={`${key}-body`} name="body" defaultValue={announcement?.body} rows={4} required maxLength={5000} />
      </Field>
      {audiences.length > 1 ? (
        <Field label="Who sees it" htmlFor={`${key}-audience`}>
          <Select
            id={`${key}-audience`}
            name="audience"
            defaultValue={announcement?.audience ?? defaultAudience ?? audiences[0]?.value}
          >
            {audiences.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <input type="hidden" name="audience" value={audiences[0]?.value ?? ""} />
      )}
      <FormMessage state={state} />
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Saving…" : announcement ? "Save changes" : "Post announcement"}
      </Button>
    </form>
  );
}
