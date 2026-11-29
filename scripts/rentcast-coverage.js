import { rentCastCoverage } from '../src/rentcast.js';

try {
  const report = await rentCastCoverage({ apiKey: process.env.RENTCAST_API_KEY });
  console.log('RentCast Montclair rental coverage · ' + report.checkedAt);
  for (const area of report.zipCodes) {
    console.log(area.zipCode + ' · ' + area.rentals + ' active Montclair rentals'
      + (area.atPageLimit ? ' · first page only' : ''));
  }
  console.log('Unique active rentals: ' + report.rentals);
  console.log('Last seen within seven days: ' + report.seenInLastWeek);
  console.log('Records with a possible original listing link: ' + report.listingLinkCandidates);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
