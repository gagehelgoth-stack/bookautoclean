// Export all models from a single file for easy importing
const User = require('./User');
const Detailer = require('./Detailer');
const Booking = require('./Booking');
const Availability = require('./Availability');
const Site = require('./Site');
const Media = require('./Media');
const Contact = require('./Contact');
const Campaign = require('./Campaign');
const TrackedLink = require('./TrackedLink');
const Click = require('./Click');
const CampaignRecipient = require('./CampaignRecipient');

module.exports = {
    User,
    Detailer,
    Booking,
    Availability,
    Site,
    Media,
    Contact,
    Campaign,
    TrackedLink,
    Click,
    CampaignRecipient
};
