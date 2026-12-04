-- Admins are assigned to projects like supervisors are (project_members), with their own member type.
ALTER TYPE "project_member_type" ADD VALUE IF NOT EXISTS 'admin';
