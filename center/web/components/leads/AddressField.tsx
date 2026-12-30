"use client";

import { useState } from "react";
import { Icon, ICONS } from "@/components/Icon";
import { TextAreaField } from "@/components/ui/form";
import type { FieldErrors } from "@/lib/client-api";
import { AddressMapPicker } from "./AddressMapPicker";

/** "Full address" box with a "Find on map" button that opens the OpenStreetMap picker; a picked place fills the box, which stays editable. */
export function AddressField({ errors, hint }: { errors?: FieldErrors; hint?: string }) {
  const [address, setAddress] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  return (
    <>
      <TextAreaField label="Full address" name="addressLine" placeholder="House/flat, building, street, landmark" value={address} onChange={(e) => setAddress(e.target.value)} errors={errors} required />
      <div className="-mt-2 flex flex-col gap-3">
        <button type="button" aria-expanded={mapOpen} onClick={() => setMapOpen((o) => !o)} className="flex w-fit cursor-pointer items-center gap-1.5 text-[14px] font-medium text-brand-text hover:underline">
          <Icon path={ICONS.pin} size={16} /> {mapOpen ? "Hide map" : "Find on map"}
        </button>
        {mapOpen && <AddressMapPicker onPick={setAddress} hint={hint} />}
      </div>
    </>
  );
}
