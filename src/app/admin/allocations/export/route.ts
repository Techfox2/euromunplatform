import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isEditionAdmin } from "@/lib/admin";
import { getEditionCountries } from "@/lib/committee";
import { csvResponse, type CsvValue } from "@/lib/csv";
import { getCommittees, getCurrentEdition } from "@/lib/edition";
import { createClient } from "@/lib/supabase/server";

/** One row per accepted delegate with their seat (or empty if they have none). */
export async function GET() {
  const [user, edition] = await Promise.all([getCurrentUser(), getCurrentEdition()]);
  if (!user || !edition || !isEditionAdmin(user, edition.id)) {
    return new NextResponse("Not authorized", { status: 403 });
  }

  const supabase = await createClient();
  const [committees, countries, { data: apps, error }, { data: allocations }] = await Promise.all([
    getCommittees(edition.id),
    getEditionCountries(edition.id),
    supabase
      .from("applications")
      .select("kind, school_name, contact_name, application_delegates(id, position, full_name, email)")
      .eq("edition_id", edition.id)
      .eq("status", "accepted")
      .order("school_name", { nullsFirst: false }),
    supabase.from("allocations").select("application_delegate_id, committee_id, country_id, user_id").eq("edition_id", edition.id),
  ]);
  if (error) return new NextResponse("Couldn't load allocations", { status: 500 });

  const committeeById = new Map(committees.map((c) => [c.id, c]));
  const countryById = new Map(countries.map((c) => [c.id, c.name]));
  const seatByDelegate = new Map((allocations ?? []).map((a) => [a.application_delegate_id, a]));

  const header = ["committee", "committee_name", "country", "delegate_name", "delegate_email", "school", "advisor", "signed_in"];
  const rows: CsvValue[][] = [];
  for (const a of apps ?? []) {
    for (const d of [...a.application_delegates].sort((x, y) => x.position - y.position)) {
      const seat = seatByDelegate.get(d.id);
      const committee = seat ? committeeById.get(seat.committee_id) : undefined;
      rows.push([
        committee?.abbreviation,
        committee?.name,
        seat ? countryById.get(seat.country_id) : "",
        d.full_name,
        d.email,
        a.kind === "school" ? a.school_name : "Individual",
        a.kind === "school" ? a.contact_name : "",
        seat ? (seat.user_id ? "yes" : "no") : "",
      ]);
    }
  }
  const order = new Map(committees.map((c, i) => [c.abbreviation, i]));
  rows.sort(
    (x, y) =>
      (order.get(String(x[0] ?? "")) ?? 999) - (order.get(String(y[0] ?? "")) ?? 999) ||
      String(x[2] ?? "").localeCompare(String(y[2] ?? "")),
  );

  return csvResponse(`${edition.slug}-allocations-${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
}
