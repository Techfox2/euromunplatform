import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { ButtonLink, Card, PageHeader, cn } from "@/components/ui";
import { requireAdminPage } from "@/lib/admin";
import { allocationsPublished, getEditionCountries } from "@/lib/committee";
import { getCommittees } from "@/lib/edition";
import { createClient } from "@/lib/supabase/server";
import { publishAllocations } from "../actions";
import { SeatDataProvider, SeatPicker, type SeatCommittee } from "./seat-picker";

export const metadata: Metadata = { title: "Allocations · Admin" };

const FILTERS = [
  { value: "all", label: "All" },
  { value: "unassigned", label: "Without a seat" },
  { value: "warnings", label: "With warnings" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

export default async function AllocationsPage({ searchParams }: PageProps<"/admin/allocations">) {
  const { edition } = await requireAdminPage();
  const { show } = await searchParams;
  const filter: Filter = FILTERS.some((f) => f.value === show) ? (show as Filter) : "all";

  const supabase = await createClient();
  const [committees, countries, { data: apps }, { data: allocations }] = await Promise.all([
    getCommittees(edition.id),
    getEditionCountries(edition.id),
    supabase
      .from("applications")
      .select(
        "id, kind, school_name, contact_name, application_delegates(id, position, full_name, mun_experience, committee_preferences, country_preferences, notes)",
      )
      .eq("edition_id", edition.id)
      .eq("status", "accepted")
      .order("school_name", { nullsFirst: false })
      .order("contact_name"),
    supabase
      .from("allocations")
      .select("application_delegate_id, committee_id, country_id, delegate_name, user_id")
      .eq("edition_id", edition.id),
  ]);

  const committeeById = new Map(committees.map((c) => [c.id, c]));
  const countryById = new Map(countries.map((c) => [c.id, c]));
  const seatByDelegate = new Map((allocations ?? []).map((a) => [a.application_delegate_id, a]));
  const seatByCountry = new Map((allocations ?? []).map((a) => [a.country_id, a]));

  const seatData: SeatCommittee[] = committees.map((c) => ({
    id: c.id,
    abbreviation: c.abbreviation,
    name: c.name,
    countries: countries
      .filter((x) => x.committee_id === c.id)
      .map((x) => {
        const seat = seatByCountry.get(x.id);
        return {
          id: x.id,
          name: x.name,
          takenBy: seat?.delegate_name ?? null,
          takenById: seat?.application_delegate_id ?? null,
        };
      }),
  }));

  // Build rows with warnings.
  const delegations = (apps ?? []).map((a) => {
    const delegates = [...a.application_delegates].sort((x, y) => x.position - y.position);
    const committeeCounts = new Map<string, number>();
    for (const d of delegates) {
      const seat = seatByDelegate.get(d.id);
      if (seat) committeeCounts.set(seat.committee_id, (committeeCounts.get(seat.committee_id) ?? 0) + 1);
    }
    const rows = delegates.map((d) => {
      const seat = seatByDelegate.get(d.id) ?? null;
      const warnings: string[] = [];
      if (seat) {
        const committee = committeeById.get(seat.committee_id);
        const country = countryById.get(seat.country_id);
        if (d.committee_preferences.length > 0 && !d.committee_preferences.includes(seat.committee_id)) {
          warnings.push("Not one of their committee choices");
        }
        const prefs = d.country_preferences.map((c) => c.trim().toLowerCase());
        if (country && prefs.length > 0 && !prefs.includes(country.name.toLowerCase())) {
          warnings.push("Not one of their country choices");
        }
        if (a.kind === "school" && (committeeCounts.get(seat.committee_id) ?? 0) > 1) {
          warnings.push(`Another delegate from this school is also in ${committee?.abbreviation ?? "this committee"}`);
        }
      }
      return { delegate: d, seat, warnings };
    });
    return { app: a, rows };
  });

  const allRows = delegations.flatMap((d) => d.rows);
  const assigned = allRows.filter((r) => r.seat).length;
  const withWarnings = allRows.filter((r) => r.warnings.length > 0).length;
  const totalSeats = countries.length;
  const published = allocationsPublished(edition.phase);

  const visible = delegations
    .map((d) => ({
      ...d,
      rows: d.rows.filter((r) =>
        filter === "unassigned" ? !r.seat : filter === "warnings" ? r.warnings.length > 0 : true,
      ),
    }))
    .filter((d) => d.rows.length > 0);

  return (
    <main>
      <PageHeader
        title="Allocations"
        description="Give every accepted delegate a committee and a country. Each country can be held by one delegate per committee."
        actions={
          <ButtonLink href="/admin/allocations/export" variant="secondary" prefetch={false}>
            Export CSV
          </ButtonLink>
        }
      />

      <ul className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Accepted delegates" value={allRows.length} />
        <Stat label="With a seat" value={assigned} />
        <Stat label="Without a seat" value={allRows.length - assigned} />
        <Stat label="Free seats" value={totalSeats - (allocations?.length ?? 0)} hint={`of ${totalSeats}`} />
      </ul>

      <Card className="mb-6 flex flex-wrap items-center justify-between gap-3">
        {published ? (
          <p className="text-sm">
            <span className="font-medium">Published.</span>{" "}
            <span className="text-muted">
              Delegates and advisors can see their seats on their dashboard. Changes you make now show up straight away.
            </span>
          </p>
        ) : (
          <>
            <p className="text-sm">
              <span className="font-medium">Not published yet.</span>{" "}
              <span className="text-muted">
                Only the secretariat and chairs can see seats. Publishing moves the conference to the Preparation phase.
              </span>
            </p>
            <form action={publishAllocations}>
              <ConfirmSubmit
                message={`Publish allocations? Delegates and advisors will see their seats, and the conference moves to the Preparation phase.${
                  assigned < allRows.length ? ` ${allRows.length - assigned} delegates don't have a seat yet.` : ""
                }`}
              >
                Publish allocations
              </ConfirmSubmit>
            </form>
          </>
        )}
      </Card>

      {committees.length === 0 || totalSeats === 0 ? (
        <p className="mb-6 rounded-lg border border-dashed border-border p-5 text-sm text-muted">
          Add countries to your committees first:{" "}
          <Link href="/admin/committees" className="font-medium text-brand hover:underline">
            Committees
          </Link>
          .
        </p>
      ) : null}

      <nav className="-mx-1 mb-4 flex gap-1 overflow-x-auto text-sm" aria-label="Filter delegates">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "all" ? "/admin/allocations" : `/admin/allocations?show=${f.value}`}
            className={cn(
              "whitespace-nowrap rounded-full border px-3 py-1",
              filter === f.value ? "border-brand bg-brand/10 text-brand" : "border-border hover:bg-surface",
            )}
          >
            {f.label}
            {f.value === "unassigned" && ` (${allRows.length - assigned})`}
            {f.value === "warnings" && ` (${withWarnings})`}
          </Link>
        ))}
      </nav>

      {allRows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted">
          No accepted delegates yet. Accept applications first.
        </p>
      ) : visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted">Nothing to show here.</p>
      ) : (
        <SeatDataProvider committees={seatData}>
          <ul className="flex flex-col gap-4">
            {visible.map(({ app, rows }) => (
              <li key={app.id}>
                <Card className="p-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
                    <Link href={`/admin/applications/${app.id}`} className="font-medium hover:underline">
                      {app.kind === "school" ? app.school_name : `${app.contact_name} (individual)`}
                    </Link>
                    {app.kind === "school" && <span className="text-sm text-muted">Advisor: {app.contact_name}</span>}
                  </div>
                  <ul className="divide-y divide-border">
                    {rows.map(({ delegate: d, seat, warnings }) => (
                      <li key={d.id} className="grid gap-3 px-4 py-3 sm:grid-cols-[1fr_16rem]">
                        <div className="min-w-0">
                          <p className="font-medium">{d.full_name}</p>
                          <p className="text-xs text-muted">
                            {d.mun_experience} MUN conference{d.mun_experience === 1 ? "" : "s"}
                            {d.committee_preferences.length > 0 &&
                              ` · Committees: ${d.committee_preferences.map((id) => committeeById.get(id)?.abbreviation ?? "?").join(", ")}`}
                            {d.country_preferences.length > 0 && ` · Countries: ${d.country_preferences.join(", ")}`}
                          </p>
                          {d.notes && <p className="mt-1 text-xs text-muted">Needs: {d.notes}</p>}
                          <p className="mt-2 text-sm">
                            {seat ? (
                              <>
                                <span className="font-medium">
                                  {committeeById.get(seat.committee_id)?.abbreviation} ·{" "}
                                  {countryById.get(seat.country_id)?.name}
                                </span>
                                <span className="ml-2 text-xs text-muted">
                                  {seat.user_id ? "Has signed in" : "Hasn't signed in yet"}
                                </span>
                              </>
                            ) : (
                              <span className="text-muted">No seat yet</span>
                            )}
                          </p>
                          {warnings.length > 0 && (
                            <ul className="mt-1 flex flex-col gap-0.5 text-xs text-amber-700 dark:text-amber-400">
                              {warnings.map((w) => (
                                <li key={w}>⚠ {w}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <SeatPicker
                          delegateId={d.id}
                          delegateName={d.full_name}
                          current={seat ? { committeeId: seat.committee_id, countryId: seat.country_id } : null}
                          preferredCommittees={d.committee_preferences}
                          preferredCountries={d.country_preferences}
                        />
                      </li>
                    ))}
                  </ul>
                </Card>
              </li>
            ))}
          </ul>
        </SeatDataProvider>
      )}
    </main>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <li>
      <Card className="h-full">
        <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">
          {value}
          {hint && <span className="ml-1 text-sm font-normal text-muted">{hint}</span>}
        </p>
      </Card>
    </li>
  );
}
