export function listingAddress({ address, unit }) {
  // Some property managers publish a page identifier without disclosing a unit number.
  if (!unit || /^Opening \d+$/.test(unit)) return address;
  const separator = unit.startsWith('MLS ') ? ' · ' : ', Unit ';
  return address + separator + unit;
}
