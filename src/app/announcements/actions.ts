"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isEditionAdmin } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";
import { getChairedCommitteeIds } from "@/lib/committee";
import { getCurrentEdition } from "@/lib/edition";
import { createClient } from "@/lib/supabase/server";

export type AnnouncementState = { error?: string; success?: string };

const announcementSchema = z.object({
  id: z.uuid().optional().or(z.literal("").transform(() => undefined)),
  title: z.string().trim().min(2, "Enter a title").max(160),
  body: z.string().trim().min(1, "Write the announcement").max(5000),
  // "public", "participants" or "committee:<uuid>"
  audience: z.string().regex(/^(public|participants|committee:[0-9a-f-]{36})$/, "Choose who sees it"),
});

/**
 * Create or edit an announcement. The secretariat can post to everyone;
 * chairs can post to the committees they chair. RLS enforces the same.
 */
export async function saveAnnouncement(_prev: AnnouncementState, formData: FormData): Promise<AnnouncementState> {
  const [user, edition] = await Promise.all([getCurrentUser(), getCurrentEdition()]);
  if (!user || !edition) return { error: "Please sign in again." };

  const parsed = announcementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const { id, title, body, audience } = parsed.data;

  const committeeId = audience.startsWith("committee:") ? audience.slice("committee:".length) : null;
  const isAdmin = isEditionAdmin(user, edition.id);
  const chairs = committeeId ? (await getChairedCommitteeIds(user.id)).includes(committeeId) : false;
  if (!isAdmin && !chairs) return { error: "You can't post to this audience." };

  const values = { title, body, committee_id: committeeId, is_public: audience === "public" };
  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("announcements").update(values).eq("id", id).eq("edition_id", edition.id).select("id")
    : await supabase.from("announcements").insert({ ...values, edition_id: edition.id }).select("id");
  if (error || !data?.length) return { error: "Couldn't save the announcement. Please try again." };

  revalidatePath("/", "layout");
  return { success: id ? "Announcement updated." : "Announcement posted." };
}

export async function deleteAnnouncement(formData: FormData): Promise<void> {
  const [user, edition] = await Promise.all([getCurrentUser(), getCurrentEdition()]);
  if (!user || !edition) throw new Error("Not authorized");
  const id = z.uuid().parse(formData.get("id"));

  const supabase = await createClient();
  const { data: announcement } = await supabase
    .from("announcements")
    .select("id, committee_id, created_by")
    .eq("id", id)
    .eq("edition_id", edition.id)
    .maybeSingle();
  if (!announcement) return;

  const isAdmin = isEditionAdmin(user, edition.id);
  const isAuthorChair =
    announcement.committee_id !== null &&
    announcement.created_by === user.id &&
    (await getChairedCommitteeIds(user.id)).includes(announcement.committee_id);
  if (!isAdmin && !isAuthorChair) throw new Error("Not authorized");

  await supabase.from("announcements").delete().eq("id", id);
  revalidatePath("/", "layout");
}
