import { z } from 'zod';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors';
import { generateUniqueSlug, slugify } from '../../utils/slug';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';

export const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  imageUrl: z.string().url().optional().nullable(),
  parentId: z.string().uuid().optional().nullable(),
  commissionRate: z.number().min(0).max(100).optional(),
  isActive: z.boolean().optional(),
});

export const updateCategorySchema = createCategorySchema.partial();

export class CategoryService {
  public static async list(includeInactive = false) {
    const categories = await prisma.category.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ parentId: 'asc' }, { name: 'asc' }],
      include: {
        _count: { select: { products: true, children: true } },
      },
    });
    return categories;
  }

  public static async getTree(includeInactive = false) {
    const categories = await prisma.category.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { name: 'asc' },
    });

    type CatNode = (typeof categories)[number] & { children: CatNode[] };
    const map = new Map<string, CatNode>();
    for (const cat of categories) {
      map.set(cat.id, { ...cat, children: [] });
    }
    const roots: CatNode[] = [];
    for (const node of map.values()) {
      if (node.parentId && map.has(node.parentId)) {
        map.get(node.parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }

  public static async getByIdOrSlug(idOrSlug: string, includeInactive = false) {
    const category = await prisma.category.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: {
        parent: true,
        children: includeInactive ? true : { where: { isActive: true } },
        _count: { select: { products: true } },
      },
    });
    if (!category) {
      throw new NotFoundError('Category not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return category;
  }

  public static async create(input: z.infer<typeof createCategorySchema>) {
    if (input.parentId) {
      const parent = await prisma.category.findUnique({ where: { id: input.parentId } });
      if (!parent) {
        throw new NotFoundError('Parent category not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
    }

    const slug = input.slug
      ? slugify(input.slug)
      : await generateUniqueSlug(input.name, async (c) => {
          return Boolean(
            await prisma.category.findUnique({ where: { slug: c }, select: { id: true } })
          );
        });

    if (input.slug) {
      const existing = await prisma.category.findUnique({ where: { slug } });
      if (existing) {
        throw new ConflictError(`Category slug "${slug}" already exists`, ErrorCode.CONFLICT_ERROR);
      }
    }

    return prisma.category.create({
      data: {
        name: input.name,
        slug,
        description: input.description ?? null,
        imageUrl: input.imageUrl ?? null,
        parentId: input.parentId ?? null,
        commissionRate: input.commissionRate ?? 10,
        isActive: input.isActive ?? true,
      },
    });
  }

  public static async update(id: string, input: z.infer<typeof updateCategorySchema>) {
    const existing = await prisma.category.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Category not found', ErrorCode.RESOURCE_NOT_FOUND);
    }

    if (input.parentId !== undefined && input.parentId !== null) {
      if (input.parentId === id) {
        throw new BadRequestError('A category cannot be its own parent', ErrorCode.BAD_REQUEST);
      }
      const parent = await prisma.category.findUnique({ where: { id: input.parentId } });
      if (!parent) {
        throw new NotFoundError('Parent category not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
      // Prevent cycles by walking ancestors
      let cursor: string | null = parent.parentId;
      const visited = new Set<string>([id, parent.id]);
      while (cursor) {
        if (visited.has(cursor)) {
          throw new BadRequestError('Circular category hierarchy detected', ErrorCode.BAD_REQUEST);
        }
        visited.add(cursor);
        const anc = await prisma.category.findUnique({
          where: { id: cursor },
          select: { parentId: true },
        });
        cursor = anc?.parentId ?? null;
      }
    }

    let nextSlug: string | undefined;
    if (input.slug !== undefined) {
      nextSlug = slugify(input.slug);
      if (nextSlug !== existing.slug) {
        const conflict = await prisma.category.findUnique({ where: { slug: nextSlug } });
        if (conflict) {
          throw new ConflictError(
            `Category slug "${nextSlug}" already exists`,
            ErrorCode.CONFLICT_ERROR
          );
        }
      }
    }

    return prisma.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
        ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        ...(input.commissionRate !== undefined ? { commissionRate: input.commissionRate } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
  }

  public static async delete(id: string) {
    const existing = await prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { products: true, children: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Category not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    if (existing._count.products > 0) {
      throw new ConflictError(
        'Cannot delete a category referenced by products; deactivate it instead',
        ErrorCode.CONFLICT_ERROR
      );
    }
    if (existing._count.children > 0) {
      throw new ConflictError(
        'Cannot delete a category with child categories; reassign or remove children first',
        ErrorCode.CONFLICT_ERROR
      );
    }
    await prisma.category.delete({ where: { id } });
    return { deleted: true, id };
  }
}

const router: Router = Router();

// Public
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const tree = req.query.tree === 'true';
    const data = tree ? await CategoryService.getTree(false) : await CategoryService.list(false);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Categories retrieved');
  } catch (err) {
    next(err);
  }
});

// Admin list (includes inactive)
router.get(
  '/admin/all',
  authenticateAccessToken,
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tree = req.query.tree === 'true';
      const data = tree ? await CategoryService.getTree(true) : await CategoryService.list(true);
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'All categories retrieved');
    } catch (err) {
      next(err);
    }
  }
);

router.get('/:idOrSlug', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await CategoryService.getByIdOrSlug(req.params.idOrSlug!, false);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Category details retrieved');
  } catch (err) {
    next(err);
  }
});

// Admin CRUD
router.post(
  '/',
  authenticateAccessToken,
  requireRole('ADMIN'),
  validateBody(createCategorySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await CategoryService.create(req.body);
      ApiResponseBuilder.success(res, data, HttpStatus.CREATED, 'Category created');
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:id',
  authenticateAccessToken,
  requireRole('ADMIN'),
  validateBody(updateCategorySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await CategoryService.update(req.params.id!, req.body);
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Category updated');
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticateAccessToken,
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await CategoryService.delete(req.params.id!);
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Category deleted');
    } catch (err) {
      next(err);
    }
  }
);

export const categoryRoutes: Router = router;
