-- An existing group or QLF1 room can never be upgraded into a direct chat.
ALTER TABLE rooms ADD COLUMN is_direct INTEGER NOT NULL DEFAULT 0 CHECK(is_direct IN (0,1));
CREATE TABLE contact_cards(
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL
);
CREATE TABLE direct_links(
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL REFERENCES contact_cards(id),
  receiver TEXT NOT NULL REFERENCES contact_cards(id),
  created INTEGER NOT NULL,
  room_id TEXT UNIQUE REFERENCES rooms(id),
  CHECK(sender<>receiver)
);
CREATE UNIQUE INDEX direct_pair ON direct_links(min(sender,receiver),max(sender,receiver));
CREATE INDEX direct_by_sender ON direct_links(sender,created DESC);
CREATE INDEX direct_by_receiver ON direct_links(receiver,created DESC);
CREATE INDEX direct_pending ON direct_links(created) WHERE room_id IS NULL;
