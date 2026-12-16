CREATE TABLE inventory_items (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, catalogue_id TEXT NOT NULL, entry_id TEXT NOT NULL,
 variant_key TEXT NOT NULL, variant_options TEXT NOT NULL CHECK(json_valid(variant_options)),
 UNIQUE(business_id,id), UNIQUE(business_id,catalogue_id,entry_id,variant_key),
 FOREIGN KEY(business_id,catalogue_id,entry_id) REFERENCES catalogue_entries(business_id,catalogue_id,id)
);
CREATE TABLE inventory_stock (
 business_id TEXT NOT NULL, branch_id TEXT NOT NULL, item_id TEXT NOT NULL,
 on_hand INTEGER NOT NULL DEFAULT 0 CHECK(on_hand BETWEEN 0 AND 1000000000),
 threshold INTEGER NOT NULL DEFAULT 0 CHECK(threshold BETWEEN 0 AND 1000000000),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), schedule TEXT NOT NULL DEFAULT 'null' CHECK(json_valid(schedule)),
 PRIMARY KEY(business_id,branch_id,item_id),
 FOREIGN KEY(business_id,branch_id) REFERENCES branches(business_id,id),
 FOREIGN KEY(business_id,item_id) REFERENCES inventory_items(business_id,id)
);
CREATE TABLE inventory_reservations (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, item_id TEXT NOT NULL,
 request_key TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 1000000),
 state TEXT NOT NULL CHECK(state IN ('held','released','consumed','expired')),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 UNIQUE(business_id,branch_id,item_id,request_key),
 FOREIGN KEY(business_id,branch_id,item_id) REFERENCES inventory_stock(business_id,branch_id,item_id)
);
CREATE INDEX inventory_holds ON inventory_reservations(business_id,branch_id,item_id,state,expires_at);
CREATE TABLE inventory_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, business_id TEXT NOT NULL, branch_id TEXT NOT NULL, item_id TEXT NOT NULL,
 actor_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL, quantity_delta INTEGER NOT NULL,
 on_hand INTEGER NOT NULL, reservation_id TEXT, reason TEXT NOT NULL, created_at INTEGER NOT NULL,
 FOREIGN KEY(business_id,branch_id,item_id) REFERENCES inventory_stock(business_id,branch_id,item_id)
);
CREATE INDEX inventory_events_scope ON inventory_events(business_id,branch_id,item_id,seq);
CREATE TRIGGER inventory_events_no_update BEFORE UPDATE ON inventory_events BEGIN SELECT RAISE(ABORT,'immutable inventory event'); END;
CREATE TRIGGER inventory_events_no_delete BEFORE DELETE ON inventory_events BEGIN SELECT RAISE(ABORT,'immutable inventory event'); END;
