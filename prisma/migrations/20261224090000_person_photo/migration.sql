-- Profile pictures. A table of its own: nothing that exists is changed.
CREATE TABLE "PersonPhoto" (
    "userId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonPhoto_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "PersonPhoto" ADD CONSTRAINT "PersonPhoto_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Browser roles get nothing: all access goes through the server.
ALTER TABLE "PersonPhoto" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "PersonPhoto" FROM anon, authenticated;
