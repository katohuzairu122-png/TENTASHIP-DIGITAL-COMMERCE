-- NEW-TDC-R03: bounded, immutable guest/merchant message thread attached to a commercial request.
-- Messages never change request state or revision (they cannot fence offers or consent), carry no contact data by design,
-- and are capped per request. Idempotent by (request, message_key).
CREATE TABLE request_messages (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 business_id TEXT NOT NULL, request_id TEXT NOT NULL,
 author TEXT NOT NULL CHECK(author IN ('customer','merchant')),
 message_key TEXT NOT NULL CHECK(length(message_key)=32),
 body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 500),
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0),
 UNIQUE(request_id,message_key),
 FOREIGN KEY(business_id,request_id) REFERENCES commercial_requests(business_id,id)
);
CREATE INDEX request_messages_by_request ON request_messages(business_id,request_id,seq);
CREATE TRIGGER request_messages_cap BEFORE INSERT ON request_messages
WHEN (SELECT COUNT(*) FROM request_messages m WHERE m.business_id=NEW.business_id AND m.request_id=NEW.request_id)>=50
BEGIN SELECT RAISE(ABORT,'message limit'); END;
CREATE TRIGGER request_messages_no_update BEFORE UPDATE ON request_messages BEGIN SELECT RAISE(ABORT,'immutable message'); END;
CREATE TRIGGER request_messages_no_delete BEFORE DELETE ON request_messages BEGIN SELECT RAISE(ABORT,'immutable message'); END;
