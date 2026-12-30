// Event catalogue. Prices are in cents (CAD). The server is the only place prices
// are read from, so a buyer can never change what they pay from the browser.
// All times are ISO strings with an explicit offset (Windsor is America/Toronto).

export const events = [
  {
    slug: 'tricks-or-treats',
    eventbriteId: '2003749374318', // sales there count against capacity here
    // Eventbrite closed Oct 22 (early bird sold out there). Final numbers, so the site
    // stops calling the Eventbrite API. Delete this to go back to live syncing.
    eventbriteFinal: { tiers: { 'first-blood': 14 }, total: 14, updatedAt: '2026-10-22T20:30:00-04:00', source: 'final' },
    eventbriteUrl: 'https://www.eventbrite.ca/e/tricks-or-treats-tickets-2003749374318',
    // Tickets sold outside the site and Eventbrite (cash / Interac). They count toward the tier
    // limit, the capacity and the door numbers. No QR: check these guests in by name.
    manualSales: [
      { tierId: 'first-blood', qty: 3, note: 'Paid by Interac e-transfer' },
      { tierId: 'treats', qty: 2, note: 'Paid by Interac e-transfer' },
    ],
    name: 'Tricks or Treats',
    tagline: 'Dress to kill.',
    proof: 'Topside and Back to School Jam both sold out.',
    summary:
      "Halloween night in Windsor. Costumes on, lights low, and $250 for the best costume in the building.",
    startsAt: '2026-10-31T23:00:00-04:00',
    endsAt: '2026-11-01T04:00:00-05:00', // clocks fall back at 2AM, so this is a 6-hour night
    venue: '3735 King St',
    city: 'Windsor, ON',
    mapUrl: 'https://maps.google.com/?q=3735+King+St+Windsor+ON',
    venueChanged: 'New location: 3735 King St, Windsor. We moved from 664 Victoria Ave. Your ticket is still valid.',
    capacity: 204, // Oct 31 night: online max set to 204 (was 200 → 205 → 210). Door walk-ins are counted separately
    ageLimit: '18+',
    prize: '$250 for best costume',
    // After the night: the costume contest runs on Instagram (times are EST, clocks fell back Nov 1).
    contest: {
      entriesClose: '2026-11-01T23:59:00-05:00',
      pollStart: '2026-11-02T12:00:00-05:00',
      pollEnd: '2026-11-02T17:00:00-05:00',
      winner: '2026-11-02T18:00:00-05:00',
      showUntil: '2026-11-03T18:00:00-05:00', // winner has 24 hours to DM, then the site stops mentioning it
    },
    statementSuffix: 'HALLOWEEN', // card statements read "GHOST ENTE* HALLOWEEN" (22-char limit)
    image: '/assets/flyer.webp',
    imageWidth: 1065,
    imageHeight: 1476,
    imageAlt: 'Tricks or Treats flyer: a purple vampire mouth with the title in dripping orange and purple letters. Dress to kill. Sat Oct 31, 11PM till late, 3735 King St, Windsor.',
    highlights: [
      { label: 'Date', value: 'Sat, Oct 31' },
      { label: 'Time', value: '11PM till late' },
      { label: 'Where', value: '3735 King St (new location)' },
      { label: 'Prize', value: '$250 best costume' },
    ],
    tiers: [
      {
        id: 'first-blood',
        eventbriteName: 'FIRST BLOOD (Early Bird)',
        soldOut: true, // closed Oct 22: shows as sold out, can't be bought
        name: 'First Blood',
        label: 'Early bird',
        description: 'The first ones in. Open to everyone.',
        price: 800,
        quantity: 30,
        salesEnd: '2026-10-31T12:00:00-04:00',
      },
      {
        id: 'treats',
        eventbriteName: 'TREATS (Ladies)',
        soldOutAt: '2026-10-31T16:10:00-04:00', // reopened for 10 min at 4PM Oct 31; locks itself again, then Last Call only
        name: 'Treats',
        label: 'Ladies',
        description: 'Checked at the door. Guys holding a Treats ticket pay the difference.',
        price: 1000,
        quantity: 200,
        salesEnd: '2026-11-01T00:00:00-04:00', // online sales stop at midnight Sat night; door only after
      },
      {
        id: 'tricks',
        eventbriteName: 'TRICKS (Guys)',
        soldOutAt: '2026-10-31T16:10:00-04:00', // reopened for 10 min at 4PM Oct 31; locks itself again, then Last Call only
        name: 'Tricks',
        label: 'Guys',
        description: 'Spend it like a trick.',
        price: 1500,
        quantity: 175,
        salesEnd: '2026-11-01T00:00:00-04:00',
      },
      {
        id: 'last-call',
        eventbriteName: 'LAST CALL (Day-Of)',
        soldOut: true, // Oct 31 night: show sold out now (everything online is sold out)
        name: 'Last Call',
        label: 'Open to all',
        description: 'For when the cheap ones are gone.',
        price: 2500,
        // Opens the moment Treats or Tricks sells out (the door switches to $25 then too).
        opensWhenSoldOut: ['treats', 'tricks'],
        salesEnd: '2026-11-01T00:00:00-04:00',
      },
    ],
    policies: [
      '18+.',
      'All sales final. If we cancel, you get a full refund. If we move, your ticket stays valid.',
      'Treats tickets are checked at the door.',
      'Sold out online. Every ticket type is gone.',
      'Ticket holders are guaranteed entry. Door sales stop when we are full.',
      'Online sales close at midnight Saturday. After that, pay at the door.',
    ],
    faq: [
      {
        q: 'Did the location change?',
        a: 'Yes. The party is now at 3735 King St, Windsor. 664 Victoria Ave is no longer the venue. Same date and time: Saturday Oct 31, 11PM till late. Every ticket bought before the change is still valid.',
      },
      {
        q: 'How do I get in?',
        a: 'Your tickets arrive on the confirmation page with a QR code for each person. Show it at the door.',
      },
      {
        q: 'How do I win the $250 best costume prize?',
        a: "Post a photo of you in your costume from the night (post or story) and tag @ghost_.entertainment by Sunday Nov 1, 11:59PM. You must be following @ghost_.entertainment to win, and your account has to be public so we can see the tag. We pick the top 4, and the poll runs on our Instagram story Monday 12PM to 5PM. The winner is announced Monday at 6PM and has 24 hours to DM us, or the prize goes to the runner-up. The $250 is paid by e-transfer. Groups enter with one photo and split the prize. No blackface, hate symbols or real-looking weapons.",
      },
      {
        q: 'Can I buy at the door?',
        a: "Online tickets are sold out. Ticket holders are guaranteed entry. If there's room on the night, we sell at the door until we're full.",
      },
      {
        q: 'Are there any extra fees?',
        a: 'No. Every ticket price already includes our per-ticket service fee. The total shows the tickets and the fee as separate lines before you pay.',
      },
    ],
  },
];

// Past events, for social proof on the home page. Only events that actually ran.
export const pastEvents = [
  {
    name: 'Tricks or Treats', date: 'Oct 31, 2026', kind: 'Halloween party', stat: 'Sold out',
    image: '/assets/flyer.webp', imageWidth: 1065, imageHeight: 1476,
    imageAlt: 'Tricks or Treats flyer: a purple vampire mouth with the title in dripping orange and purple letters. Dress to kill. Sat Oct 31, 3735 King St, Windsor.',
    // Tap the flyer: what happened that night. Videos are silent loops.
    recap: {
      line: 'Halloween on the actual night, in a full basketball court. Lasers, fog, costumes everywhere and $250 for the best one.',
      video: '/media/recaps/tricks-or-treats.mp4', poster: '/media/recaps/tot-1.webp',
      photos: [
        { src: '/media/recaps/tot-1.webp', alt: 'Hands up under purple light at Tricks or Treats' },
        { src: '/media/recaps/tot-2.webp', alt: 'The crowd from above, lasers through the fog' },
        { src: '/media/recaps/tot-3.webp', alt: 'The DJ laptop with the GHOST sticker in the light beams' },
      ],
    },
  },
  {
    name: 'Back to School Jam', date: 'Sept 12, 2026', kind: 'House party', stat: 'Sold out',
    image: '/assets/past-back-to-school-jam.webp', imageWidth: 943, imageHeight: 1668,
    imageAlt: 'Back to School Jam flyer: a packed house party crowd. Sat Sept 12, 10PM till late, 2333 University Ave W, $10 entry.',
    recap: {
      line: 'First party of the semester. More than 200 people in one house, $10 at the door, packed till half two.',
      video: '/media/recaps/back-to-school-jam.mp4', poster: '/media/recaps/bts-1.webp',
      photos: [
        { src: '/media/recaps/bts-1.webp', alt: 'A full living room dancing at Back to School Jam' },
        { src: '/media/recaps/bts-2.webp', alt: 'The DJ in a red bandana, mixing' },
        { src: '/media/recaps/bts-3.webp', alt: 'A packed room, everyone dancing' },
      ],
    },
  },
  {
    name: 'Topside', date: 'June 20, 2026', kind: 'Rooftop day party', stat: 'Sold out',
    image: '/assets/past-topside.webp', imageWidth: 900, imageHeight: 1600,
    imageAlt: 'Topside Rooftop Party flyer: an all-white crowd on a rooftop at The Well Windsor. Saturday June 20, 3PM to 8PM.',
    recap: {
      line: "Windsor's first rooftop day party. All white, skyline views and DJ Mikey from three till eight.",
      facts: 'Saturday, June 20, 3 to 8PM at The Well, 875 Erie St E. 80 tickets, sold out.',
      // TOPSIDE was the city's first rooftop party, so it gets the feature layout (lead photo + mosaic)
      layout: 'feature',
      photos: [   // only the photos Ghost posted on Instagram (consent rule)
        { src: '/media/recaps/topside-5.webp', alt: 'The crew in white posing on the rooftop at golden hour' },
        { src: '/media/recaps/topside-1.webp', alt: 'Crowd in white dancing on the rooftop under a blue sky' },
        { src: '/media/recaps/topside-2.webp', alt: 'Hands up on the rooftop' },
        { src: '/media/recaps/topside-3.webp', alt: 'Friends in white on the rooftop' },
        { src: '/media/recaps/topside-4.webp', alt: 'Two friends posing in white on the rooftop' },
        { src: '/media/recaps/topside-6.webp', alt: 'The rooftop bar full of people in white' },
      ],
    },
  },
  {
    // the kickoff: never "sold out", it's where it started
    name: 'BBQ', date: 'May 16, 2026', kind: 'Backyard day party', stat: 'Where it started',
    image: '/assets/past-bbq.webp', imageWidth: 900, imageHeight: 1200,
    imageAlt: 'BBQ party flyer: grilled food, Saturday May 16, 12 to 8PM, everyone is invited.',
    recap: {
      line: 'Where it started. A barbecue in a Windsor backyard: about 100 people, food and drinks on Ghost, then the after party once it got dark.',
      // one film: the day, the sun goes down (grade dims to dusk), blends into the after party, ends on the GHOST card
      video: '/media/recaps/bbq-day-to-night.mp4',
      poster: '/media/recaps/bbq-1.webp',
      photos: [],
    },
  },
];

export function findEvent(slug) {
  return events.find((e) => e.slug === slug) || null;
}
