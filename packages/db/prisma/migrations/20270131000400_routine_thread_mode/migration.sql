-- Where a routine's runs happen. Every existing routine keeps running in its bot's chat.
CREATE TYPE "RoutineThreadMode" AS ENUM ('main', 'new', 'keyed');
ALTER TABLE "routines" ADD COLUMN "threadMode" "RoutineThreadMode" NOT NULL DEFAULT 'main';
