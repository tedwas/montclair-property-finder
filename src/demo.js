import { assemble } from './model.js';

export function demoListings(now) {
  const date = days => new Date(Date.parse(now) - days * 86400000).toISOString();
  const house = { address: '28 Marion Rd', intent: 'buy', price: 1195000, beds: 4, baths: 3,
    sqft: 2640, neighborhood: 'Upper Montclair', propertyType: 'Single-family', station: 'Upper Montclair' };
  const rental = { address: '12 Sample Lane', unit: '2', intent: 'rent', price: 3150, beds: 2, baths: 1,
    sqft: 1150, neighborhood: 'Walnut Street', propertyType: 'Apartment', station: 'Walnut Street',
    petsAllowed: true, petPolicy: 'Cats allowed. Dogs considered with approval.', parking: true };
  const condo = { address: '45 Example Ave', intent: 'buy', price: 649000, beds: 2, baths: 2,
    sqft: 1290, neighborhood: 'Montclair Center', propertyType: 'Condo', station: 'Bay Street' };
  const batch = (name, rows, origin = name) => ({ id: name, name, origin, rows });
  let rows = assemble([], [batch('Brokerage example', [{ ...condo, price: 675000, status: 'Active' }])], date(5));
  rows = assemble(rows, [batch('Brokerage example', [{ ...condo, status: 'Active' }]),
    batch('MLS example', [{ ...condo, status: 'Active' }]),
    batch('Rental feed example', [{ ...rental, status: 'Active' }])], date(2));
  return assemble(rows, [
    batch('Homes.com example', [{ ...house, status: 'Active', reportedAt: date(4) }], 'Example MLS'),
    batch('Realtor.com example', [{ ...house, address: '28 Marion Road', status: 'Pending', reportedAt: date(0) }], 'Example MLS')
  ], date(0));
}
