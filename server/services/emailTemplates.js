// Starting points detailers can edit. {{firstName}} and {{businessName}} are filled in per customer.
module.exports = [
    { id: 'special-offer', name: 'Special offer', subject: 'A special offer from {{businessName}}',
      body: 'Hi {{firstName}},\n\nThanks for trusting {{businessName}} with your vehicle. For a limited time we are offering [describe your offer, for example 15% off a full detail].\n\nSpots fill up fast, so book soon.',
      buttonLabel: 'Book now' },
    { id: 'rebook-reminder', name: 'Time for another detail', subject: 'Ready for your next detail, {{firstName}}?',
      body: 'Hi {{firstName}},\n\nIt has been a while since your last visit. Regular detailing keeps your paint protected and your interior fresh.\n\nWe would love to get your vehicle looking like new again.',
      buttonLabel: 'Schedule a detail' },
    { id: 'seasonal', name: 'Seasonal tip and offer', subject: 'Get your vehicle ready for the season',
      body: 'Hi {{firstName}},\n\nThe weather is changing and your vehicle needs a little extra care. This season we recommend a wash and protective coating to guard against [salt, sun, dust or pollen].\n\nAsk about our seasonal package.',
      buttonLabel: 'See our services' },
    { id: 'review-request', name: 'Thank you and review request', subject: 'Thank you from {{businessName}}',
      body: 'Hi {{firstName}},\n\nThank you for choosing {{businessName}}. We hope you love the results.\n\nIf you have a minute, a quick review helps other car owners find us and means a lot to a small business.',
      buttonLabel: 'Leave a review' },
    { id: 'new-service', name: 'New service announcement', subject: 'New at {{businessName}}',
      body: 'Hi {{firstName}},\n\nWe are excited to share a new service: [name your new service]. [Say what it does and who it is for.]\n\nIntroductory pricing is available for our existing customers.',
      buttonLabel: 'Learn more' },
    { id: 'blank', name: 'Start from scratch', subject: '', body: 'Hi {{firstName}},\n\n', buttonLabel: '' }
];
