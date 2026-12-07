import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { CurrentUser } from "@/lib/auth";
import { isEditionAdmin } from "@/lib/admin";
import type { Announcement, Committee, EditionPhase } from "@/lib/database.types";

/** Delegates and advisors can see allocations from this phase on (mirrors private.allocations_published). */
export function allocationsPublished(phase: EditionPhase): boolean {
  return ["preparation", "conference", "wrap_up", "archived"].includes(phase);
}

export const getCommittee = cache(async (id: string): Promise<Committee | null> => {
  const supabase = await createClient();
  const { data } = await supabase.from("committees").select("*").eq("id", id).maybeSingle();
  return data;
});

export type CountryRow = { id: string; committee_id: string; name: string; sort_order: number };

/** The country matrix of an edition: every committee's countries. */
export const getEditionCountries = cache(async (editionId: string): Promise<CountryRow[]> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("committee_countries")
    .select("id, committee_id, name, sort_order, committee:committees!inner(edition_id)")
    .eq("committee.edition_id", editionId)
    .order("sort_order")
    .order("name");
  return (data ?? []).map(({ id, committee_id, name, sort_order }) => ({ id, committee_id, name, sort_order }));
});

/** Committees the user chairs (ids). */
export const getChairedCommitteeIds = cache(async (userId: string): Promise<string[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("committee_chairs").select("committee_id").eq("user_id", userId);
  return (data ?? []).map((r) => r.committee_id);
});

/** What the user may do in a committee. The database enforces the same rules. */
export async function getCommitteeAccess(user: CurrentUser | null, committee: Committee) {
  if (!user) return { isAdmin: false, isChair: false, canPost: false };
  const isAdmin = isEditionAdmin(user, committee.edition_id);
  const isChair = (await getChairedCommitteeIds(user.id)).includes(committee.id);
  return { isAdmin, isChair, canPost: isAdmin || isChair };
}

export type AnnouncementWithCommittee = Announcement & {
  committee: { id: string; abbreviation: string; name: string } | null;
};

/** Announcements the current visitor may see (RLS decides), newest first. */
export async function getAnnouncements(
  editionId: string,
  opts: { committeeId?: string; publicOnly?: boolean; limit?: number } = {},
): Promise<AnnouncementWithCommittee[]> {
  const supabase = await createClient();
  let query = supabase
    .from("announcements")
    .select("*, committee:committees(id, abbreviation, name)")
    .eq("edition_id", editionId)
    .order("created_at", { ascending: false })
    .limit(opts.limit ?? 50);
  if (opts.committeeId) query = query.eq("committee_id", opts.committeeId);
  if (opts.publicOnly) query = query.eq("is_public", true);
  const { data } = await query;
  return data ?? [];
}
