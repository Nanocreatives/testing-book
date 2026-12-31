import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Sequelize } from 'sequelize';
import membersCheckRoute from './check.js';

vi.mock('../../middleware/auth.js', () => ({
  default: () => ({
    verifySignedIn: vi.fn((req, res, next) => {
      req.userId = 7;
      next();
    }),
  }),
}));

const administrator = { value: false };
vi.mock('../../middleware/administrator.js', () => ({
  isAdministrator: vi.fn(async () => administrator.value),
}));

const mockMember = { findAll: vi.fn() };
vi.mock('../../models/members.js', () => ({ default: () => mockMember }));

const mockProject = { findAll: vi.fn() };
vi.mock('../../models/projects.js', () => ({ default: () => mockProject }));

function makeApp() {
  const app = express();
  const sequelize = new Sequelize({ dialect: 'sqlite', logging: false });
  app.use('/members', membersCheckRoute(sequelize));
  return app;
}

describe('GET /members/check', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    administrator.value = false;
    mockMember.findAll.mockResolvedValue([{ projectId: 2, role: 2 }]);
  });

  it('lists only the memberships of a user', async () => {
    mockProject.findAll.mockResolvedValue([]);
    const res = await request(makeApp()).get('/members/check');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ projectId: 2, isOwner: false, isMember: true, role: 2 }]);
  });

  it('makes an administrator manager of every project, over a reporter membership', async () => {
    administrator.value = true;
    mockProject.findAll.mockImplementation(async ({ where } = {}) =>
      where
        ? []
        : [
            { id: 2, userId: 1 },
            { id: 3, userId: 7 },
          ]
    );
    const res = await request(makeApp()).get('/members/check');
    expect(res.body).toEqual([
      { projectId: 2, isOwner: false, isMember: true, role: 0 },
      { projectId: 3, isOwner: true, isMember: true, role: 0 },
    ]);
  });
});
