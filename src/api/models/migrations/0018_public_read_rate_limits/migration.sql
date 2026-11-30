CREATE TABLE content.rate_limit_buckets (
    bucket_key VARCHAR(250) PRIMARY KEY,
    window_start TIMESTAMPTZ(6) NOT NULL,
    expires_at TIMESTAMPTZ(6) NOT NULL,
    count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_content_rate_limit_expiry
    ON content.rate_limit_buckets (expires_at);
