import type { userRoleEnum, userStatusEnum } from "@db/schema";

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type UserStatus = (typeof userStatusEnum.enumValues)[number];

export type UserListQuery = {
  page?: number | string;
  limit?: number | string;
  search?: string;
  role?: string;
  status?: UserStatus;
};

export type CreateUserBody = {
  name: string;
  username: string;
  email: string;
  mobile?: string;
  role: UserRole;
  status?: UserStatus;
  password: string;
  /** Admins: the only projects they may see (at least one). */
  projectIds?: string[];
};

export type UpdateUserBody = {
  name?: string;
  email?: string;
  username?: string;
  mobile?: string;
  /** Profile photo URL; "" removes it. */
  avatarUrl?: string;
  role?: UserRole;
  status?: UserStatus;
  /** Admins: replaces the projects they may see. */
  projectIds?: string[];
};

export type ResetPasswordBody = {
  password: string;
};
