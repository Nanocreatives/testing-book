import { DataTypes } from 'sequelize';
import defineUser from '../models/users.js';
import { roles } from '../routes/users/authSettings.js';

/**
 * An instance administrator holds a manager's authority on every project,
 * whether or not they were invited to it.
 */
export async function isAdministrator(sequelize, userId) {
  if (!userId) return false;
  const User = defineUser(sequelize, DataTypes);
  const user = await User.findByPk(userId);
  const adminRoleIndex = roles.findIndex((entry) => entry.uid === 'administrator');
  return !!user && user.role === adminRoleIndex;
}
