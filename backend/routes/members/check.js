import express from 'express';
const router = express.Router();
import { DataTypes } from 'sequelize';
import defineMember from '../../models/members.js';
import defineProject from '../../models/projects.js';
import authMiddleware from '../../middleware/auth.js';
import { isAdministrator } from '../../middleware/administrator.js';

export default function (sequelize) {
  const { verifySignedIn } = authMiddleware(sequelize);
  const Member = defineMember(sequelize, DataTypes);
  const Project = defineProject(sequelize, DataTypes);

  router.get('/check', verifySignedIn, async (req, res) => {
    const userId = req.userId;

    if (!userId) {
      return res.status(400).json({ error: 'userId is required' });
    }

    try {
      const members = await Member.findAll({
        where: {
          userId: userId,
        },
      });

      const myProjects = await Project.findAll({
        where: {
          userId: userId,
        },
      });

      const projectRoles = members.map((member) => {
        return { projectId: member.projectId, isOwner: false, isMember: true, role: member.role };
      });
      const ownProjectRoles = myProjects.map((project) => {
        return { projectId: project.id, isOwner: true, isMember: true, role: 0 };
      });
      projectRoles.push(...ownProjectRoles);

      // An administrator manages every project, invited or not; a lesser
      // membership listed alongside would be read first by the interface.
      if (await isAdministrator(sequelize, userId)) {
        const everyProject = await Project.findAll({ attributes: ['id', 'userId'] });
        const adminRoles = everyProject.map((project) => {
          return { projectId: project.id, isOwner: project.userId === userId, isMember: true, role: 0 };
        });
        return res.json(adminRoles);
      }

      res.json(projectRoles);
    } catch (error) {
      console.error(error);
      res.status(500).send('Internal Server Error');
    }
  });

  return router;
}
