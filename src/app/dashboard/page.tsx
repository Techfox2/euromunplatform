import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { withdrawApplication } from "@/app/apply/actions";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { ButtonLink, Card, StatusBadge } from "@/components/ui";
import { isEditionAdmin } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";
import { AnnouncementList } from "@/components/announcement-list";
import { allocationsPublished, getAnnouncements, getChairedCommitteeIds, getEditionCountries } from "@/lib/committee";
import {
  formatDate,
  getCommittees,
  getCurrentEdition,
  isRegistrationOpen,
  PHASE_LABELS,
  STATUS_LABELS,
} from "@/lib/edition";
import { createClient } from "@/lib/supabase/server";
import type { AppRole } from "@/lib/database.types";

export const metadata: Metadata = { title: "Dashboard" };

const ROLE_LABELS: Record<AppRole, string> = {
  admin: "Secretariat",
  advisor: "Faculty advisor",
  chair: "Chair",
  delegate: "Delegate",
};

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const { saved } = await searchParams;
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
      {saved && (
        <p role="status" className="mt-4 rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
          Your application has been saved.
        </p>
      )}
      <Suspense fallback={<p className="mt-6 text-muted">Loading…</p>}>
        <DashboardContent />
      </Suspense>
    </main>
  );
}

async function DashboardContent() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/dashboard");

  const edition = await getCurrentEdition();
  const supabase = await createClient();
  const { data: application } = edition
    ? await supabase
        .from("applications")
        .select("id, kind, status, school_name, decision_message, submitted_at, updated_at, application_delegates(count)")
        .eq("edition_id", edition.id)
        .eq("applicant_id", user.id)
        .maybeSingle()
    : { data: null };

  const open = isRegistrationOpen(edition);
  const delegateCount = application?.application_delegates?.[0]?.count ?? 0;
  const roles = edition ? (user.memberships.find((m) => m.editionId === edition.id)?.roles ?? []) : [];
  const published = edition ? allocationsPublished(edition.phase) : false;

  // Seats, chaired committees, the delegation's seats and announcements (RLS filters all of these).
  const [{ data: mySeats }, chairedIds, { data: delegation }, announcements, countries, committees] = edition
    ? await Promise.all([
        supabase
          .from("allocations")
          .select("committee_id, country_id")
          .eq("edition_id", edition.id)
          .eq("user_id", user.id),
        getChairedCommitteeIds(user.id),
        application?.kind === "school" && application.status === "accepted"
          ? supabase
              .from("application_delegates")
              .select("id, position, full_name, allocation:allocations(committee_id, country_id, user_id)")
              .eq("application_id", application.id)
              .order("position")
          : Promise.resolve({ data: null }),
        getAnnouncements(edition.id, { limit: 10 }),
        getEditionCountries(edition.id),
        getCommittees(edition.id),
      ])
    : [{ data: null }, [], { data: null }, [], [], []];

  const committeeById = new Map(committees.map((c) => [c.id, c]));
  const countryName = new Map(countries.map((c) => [c.id, c.name]));
  const seatLabel = (s: { committee_id: string; country_id: string }) =>
    `${countryName.get(s.country_id) ?? "?"} · ${committeeById.get(s.committee_id)?.name ?? "?"}`;

  return (
    <div className="mt-6 flex flex-col gap-6">
      <Card>
        <p className="text-sm text-muted">Signed in as</p>
        <p className="font-medium">{user.fullName ?? user.email}</p>
        {user.fullName && <p className="text-sm text-muted">{user.email}</p>}
        {user.isSuperadmin && (
          <span className="mt-2 inline-block rounded bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand">
            Platform admin
          </span>
        )}
      </Card>

      {edition && isEditionAdmin(user, edition.id) && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-medium">Secretariat</p>
            <p className="text-sm text-muted">Manage {edition.name}: settings, committees and applications.</p>
          </div>
          <ButtonLink href="/admin">Open admin</ButtonLink>
        </Card>
      )}


      {edition && (mySeats?.length ?? 0) > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Your seat</h2>
          <ul className="flex flex-col gap-3">
            {mySeats!.map((s) => (
              <li key={s.country_id}>
                <Card className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xl font-semibold">{countryName.get(s.country_id)}</p>
                    <p className="text-sm text-muted">
                      {committeeById.get(s.committee_id)?.abbreviation} · {committeeById.get(s.committee_id)?.name}
                    </p>
                  </div>
                  <ButtonLink href={`/committees/${s.committee_id}`}>Open committee</ButtonLink>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      {edition && roles.includes("delegate") && (mySeats?.length ?? 0) === 0 && !published && (
        <Card>
          <p className="font-medium">Your seat</p>
          <p className="mt-1 text-sm text-muted">
            The secretariat is assigning countries and committees. Your seat will appear here once allocations are
            published.
          </p>
        </Card>
      )}

      {edition && chairedIds.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Committees you chair</h2>
          <ul className="flex flex-col gap-3">
            {chairedIds.map((id) => {
              const c = committeeById.get(id);
              if (!c) return null;
              return (
                <li key={id}>
                  <Card className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-medium">{c.name}</p>
                      <p className="text-sm text-muted">{c.abbreviation}</p>
                    </div>
                    <ButtonLink href={`/committees/${id}`} variant="secondary">
                      Open committee
                    </ButtonLink>
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {delegation && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Your delegation</h2>
          {!published ? (
            <Card>
              <p className="text-sm text-muted">
                The secretariat is assigning countries and committees. Your delegates&apos; seats will appear here once
                allocations are published.
              </p>
            </Card>
          ) : (
            <>
              <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                {delegation.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <div>
                      <p className="font-medium">{d.full_name}</p>
                      <p className="text-sm text-muted">
                        {d.allocation ? seatLabel(d.allocation) : "No seat yet"}
                      </p>
                    </div>
                    {d.allocation && (
                      <span className="text-xs text-muted">
                        {d.allocation.user_id ? "Has signed in" : "Hasn't signed in yet"}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">
                Ask your delegates to sign in with the email address you entered for them. They&apos;ll see their seat and
                committee page.
              </p>
            </>
          )}
        </section>
      )}

      {edition && (roles.length > 0 || announcements.length > 0) && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Announcements</h2>
          <AnnouncementList announcements={announcements} linkCommittees />
        </section>
      )}

      {edition && (application || open || roles.length === 0) && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Your application for {edition.name}</h2>
          {!application ? (
            <Card className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-muted">
                <p>{open ? "You haven't applied yet." : "Registration isn't open right now."}</p>
                <p className="mt-1 text-xs">
                  Registered by your school? You don&apos;t need to apply yourself. Your seat appears here once allocations
                  are published, as long as you signed in with the email address your school entered.
                </p>
              </div>
              {open && <ButtonLink href="/apply">Apply now</ButtonLink>}
            </Card>
          ) : (
            <Card className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-medium">
                    {application.kind === "school"
                      ? `School delegation${application.school_name ? `: ${application.school_name}` : ""}`
                      : "Individual delegate"}
                  </p>
                  <p className="text-sm text-muted">
                    {application.kind === "school" && `${delegateCount} delegate${delegateCount === 1 ? "" : "s"} · `}
                    Submitted {formatDate(application.submitted_at)}
                  </p>
                </div>
                <StatusBadge status={application.status} label={STATUS_LABELS[application.status]} />
              </div>

              {application.decision_message && (
                <div className="rounded-md border border-border bg-background p-3 text-sm">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted">Message from the secretariat</p>
                  <p className="mt-1 whitespace-pre-line">{application.decision_message}</p>
                </div>
              )}

              {application.status === "submitted" && (
                <p className="text-sm text-muted">
                  The secretariat will review your application. You&apos;ll see the decision here.
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                {application.status === "submitted" && open && (
                  <ButtonLink href="/apply" variant="secondary">
                    Edit application
                  </ButtonLink>
                )}
                {["submitted", "waitlisted", "accepted"].includes(application.status) && (
                  <form action={withdrawApplication}>
                    <input type="hidden" name="application_id" value={application.id} />
                    <ConfirmSubmit
                      variant="danger"
                      message="Withdraw your application? You won't be able to apply again for this conference."
                    >
                      Withdraw
                    </ConfirmSubmit>
                  </form>
                )}
              </div>
            </Card>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-lg font-semibold">Your roles</h2>
        {user.memberships.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-5 text-sm text-muted">
            You don&apos;t have a role in any conference yet. Once your application is accepted or the secretariat adds
            you, it will show up here.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {user.memberships.map((m) => (
              <li key={m.editionId}>
                <Card>
                  <div className="flex items-center justify-between gap-4">
                    <p className="font-medium">{m.editionName}</p>
                    <span className="text-xs uppercase tracking-wide text-muted">{PHASE_LABELS[m.phase]}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted">{m.roles.map((r) => ROLE_LABELS[r]).join(" · ")}</p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
