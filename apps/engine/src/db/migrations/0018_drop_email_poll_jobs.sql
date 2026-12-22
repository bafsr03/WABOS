-- The payment-email poller stopped being a durable job and became a global,
-- tenant-aware sweep (workers/payment-email-poller.ts). Any 'payment.email_poll'
-- row still sitting in the queue now has no handler, so the poller would mark it
-- 'dead' and log an error on the first drain after deploy.
--
-- Delete them instead: they carried no payload and no state worth keeping — the
-- sweep rediscovers every tenant with email ingestion on from the settings table
-- on its next tick.
DELETE FROM jobs WHERE type = 'payment.email_poll';
