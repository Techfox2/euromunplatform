import Link from "next/link";
import type { ReactNode } from "react";
import { deleteAnnouncement } from "@/app/announcements/actions";
import { ConfirmSubmit } from "@/components/confirm-submit";
import type { AnnouncementWithCommittee } from "@/lib/committee";

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

export function audienceLabel(a: Pick<AnnouncementWithCommittee, "is_public" | "committee">): string {
  if (a.committee) return a.committee.abbreviation;
  return a.is_public ? "Public" : "All participants";
}

/** A list of announcements. `canDelete` decides per item whether to show a delete button. */
export function AnnouncementList({
  announcements,
  canDelete,
  renderEdit,
  showAudience = true,
  linkCommittees = false,
  empty = "No announcements yet.",
}: {
  announcements: AnnouncementWithCommittee[];
  canDelete?: (a: AnnouncementWithCommittee) => boolean;
  /** An edit form for the item, or null if the viewer can't edit it. */
  renderEdit?: (a: AnnouncementWithCommittee) => ReactNode;
  showAudience?: boolean;
  linkCommittees?: boolean;
  empty?: string;
}) {
  if (announcements.length === 0) {
    return <p className="rounded-lg border border-dashed border-border p-5 text-sm text-muted">{empty}</p>;
  }

  return (
    <ul className="flex flex-col gap-3">
      {announcements.map((a) => (
        <li key={a.id} className="rounded-lg border border-border bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-medium">{a.title}</h3>
            <p className="text-xs text-muted">
              {showAudience &&
                (linkCommittees && a.committee ? (
                  <Link href={`/committees/${a.committee.id}`} className="font-medium text-brand hover:underline">
                    {a.committee.abbreviation}
                  </Link>
                ) : (
                  <span className="font-medium">{audienceLabel(a)}</span>
                ))}
              {showAudience && " · "}
              <time dateTime={a.created_at}>{dateTimeFmt.format(new Date(a.created_at))} UTC</time>
            </p>
          </div>
          <p className="mt-2 whitespace-pre-line text-sm">{a.body}</p>
          <AnnouncementActions announcement={a} edit={renderEdit?.(a)} canDelete={canDelete?.(a) ?? false} />
        </li>
      ))}
    </ul>
  );
}

function AnnouncementActions({
  announcement: a,
  edit,
  canDelete,
}: {
  announcement: AnnouncementWithCommittee;
  edit: ReactNode;
  canDelete: boolean;
}) {
  if (!edit && !canDelete) return null;
  return (
    <div className="mt-2 flex flex-col gap-2">
      {edit && (
        <details>
          <summary className="cursor-pointer text-xs font-medium text-muted hover:text-foreground">Edit</summary>
          <div className="mt-2 rounded-md border border-border bg-background p-3">{edit}</div>
        </details>
      )}
      {canDelete && (
        <form action={deleteAnnouncement}>
          <input type="hidden" name="id" value={a.id} />
          <ConfirmSubmit variant="ghost" className="h-8 px-2 text-xs" message={`Delete “${a.title}”?`}>
            Delete
          </ConfirmSubmit>
        </form>
      )}
    </div>
  );
}
