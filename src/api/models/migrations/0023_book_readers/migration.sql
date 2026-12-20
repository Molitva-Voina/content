BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE content.library_book_readers (
  book_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  last_read_at TIMESTAMPTZ(6) NOT NULL,
  PRIMARY KEY (book_id, user_id),
  CONSTRAINT fk_library_reader_book FOREIGN KEY (book_id) REFERENCES content.library_books(id) ON DELETE CASCADE
);
CREATE INDEX idx_content_reader_date ON content.library_book_readers(last_read_at);
COMMIT;
