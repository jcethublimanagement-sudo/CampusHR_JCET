-- When each allowed biometric machine last reached the server.
CREATE TABLE "biometric_devices" (
    "serial_number" TEXT NOT NULL,
    "last_contact_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "biometric_devices_pkey" PRIMARY KEY ("serial_number")
);
