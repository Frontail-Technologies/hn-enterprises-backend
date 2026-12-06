-- LMC pipe testing can now be recorded as failed (it was saved as "testing pending" before).
ALTER TYPE "public"."lmc_pipe_status" ADD VALUE IF NOT EXISTS 'testing_failed';
