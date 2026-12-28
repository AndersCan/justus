/** The people in the saved file of known devices. Rules in known-devices.ts. */
import { type DeviceBundle, isTextJSON, readDeviceBundle } from "../membership/records";

type SavedPerson = { bundle: DeviceBundle; shutOut: string[] };

function readSavedPerson(value: unknown): SavedPerson | undefined {
  const bundle = readDeviceBundle(value);
  const saved = isTextJSON(value) ? value.shutOut : undefined;
  if (bundle === undefined || !Array.isArray(saved)) return undefined;
  const shutOut = saved.flatMap((each: unknown) => (typeof each === "string" ? each : []));
  return { bundle, shutOut };
}

/** The people in the saved file; undefined when it has another shape. */
export function readSavedPeople(value: unknown): SavedPerson[] | undefined {
  if (!isTextJSON(value) || value.version !== 1) return undefined;
  if (!Array.isArray(value.people)) return undefined;
  const people = value.people.flatMap((each: unknown) => readSavedPerson(each) ?? []);
  return people.length === value.people.length ? people : undefined;
}
