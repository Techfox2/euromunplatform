"use client";

import { createContext, useContext, useState, useActionState, type ReactNode } from "react";
import { Button, FormMessage, Select } from "@/components/ui";
import { assignSeat, type ActionState } from "../actions";

export type SeatCommittee = {
  id: string;
  abbreviation: string;
  name: string;
  countries: { id: string; name: string; takenBy: string | null; takenById: string | null }[];
};

// The country matrix is sent to the browser once and shared by every row.
const SeatDataContext = createContext<SeatCommittee[]>([]);

export function SeatDataProvider({ committees, children }: { committees: SeatCommittee[]; children: ReactNode }) {
  return <SeatDataContext.Provider value={committees}>{children}</SeatDataContext.Provider>;
}

export function SeatPicker({
  delegateId,
  delegateName,
  current,
  preferredCommittees,
  preferredCountries,
}: {
  delegateId: string;
  delegateName: string;
  current: { committeeId: string; countryId: string } | null;
  preferredCommittees: string[];
  preferredCountries: string[];
}) {
  const committees = useContext(SeatDataContext);
  const [open, setOpen] = useState(false);
  const [committeeId, setCommitteeId] = useState(current?.committeeId ?? preferredCommittees[0] ?? "");
  const [countryId, setCountryId] = useState(current?.countryId ?? "");
  const [state, action, pending] = useActionState<ActionState, FormData>(async (prev, formData) => {
    const result = await assignSeat(prev, formData);
    if (result.success) setOpen(false);
    return result;
  }, {});

  if (!open) {
    return (
      <div className="flex flex-col items-start gap-1">
        <Button type="button" variant={current ? "secondary" : "primary"} className="h-8 px-3" onClick={() => setOpen(true)}>
          {current ? "Change" : "Assign seat"}
        </Button>
        {state.error && <FormMessage state={state} />}
      </div>
    );
  }

  const prefCountries = new Set(preferredCountries.map((c) => c.trim().toLowerCase()));
  const committee = committees.find((c) => c.id === committeeId);
  const freeCount = (c: SeatCommittee) => c.countries.filter((x) => !x.takenById || x.takenById === delegateId).length;

  return (
    <form action={action} className="flex w-full flex-col gap-2 rounded-md border border-border bg-background p-3">
      <input type="hidden" name="application_delegate_id" value={delegateId} />
      <label className="text-xs font-medium text-muted" htmlFor={`committee-${delegateId}`}>
        Committee
      </label>
      <Select
        id={`committee-${delegateId}`}
        value={committeeId}
        onChange={(e) => {
          setCommitteeId(e.target.value);
          setCountryId("");
        }}
      >
        <option value="" disabled>
          Choose a committee
        </option>
        {committees.map((c) => (
          <option key={c.id} value={c.id}>
            {preferredCommittees.includes(c.id) ? "★ " : ""}
            {c.abbreviation} · {c.name} ({freeCount(c)} free)
          </option>
        ))}
      </Select>
      <label className="text-xs font-medium text-muted" htmlFor={`country-${delegateId}`}>
        Country
      </label>
      <Select
        id={`country-${delegateId}`}
        name="country_id"
        value={countryId}
        onChange={(e) => setCountryId(e.target.value)}
        disabled={!committee}
        required
      >
        <option value="" disabled>
          {committee && committee.countries.length === 0 ? "This committee has no countries yet" : "Choose a country"}
        </option>
        {committee?.countries.map((c) => {
          const takenByOther = c.takenById !== null && c.takenById !== delegateId;
          return (
            <option key={c.id} value={c.id} disabled={takenByOther}>
              {prefCountries.has(c.name.toLowerCase()) ? "★ " : ""}
              {c.name}
              {takenByOther ? ` (taken by ${c.takenBy})` : ""}
            </option>
          );
        })}
      </Select>
      <p className="text-xs text-muted">★ = one of {delegateName}&apos;s preferences</p>
      <FormMessage state={state} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="h-8 px-3" disabled={pending || !countryId}>
          {pending ? "Saving…" : "Save seat"}
        </Button>
        {current && (
          <Button
            type="submit"
            variant="danger"
            className="h-8 px-3"
            disabled={pending}
            formNoValidate
            name="remove"
            value="1"
          >
            Remove seat
          </Button>
        )}
        <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
