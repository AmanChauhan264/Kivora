import { Request, Response, NextFunction, Router } from 'express';
import { addressSchema } from '@kivora/validation';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { NotFoundError } from '../../utils/errors';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { validateBody } from '../auth/auth.validation';

export const updateAddressSchema = addressSchema.partial();

export class AddressService {
  public static async list(userId: string) {
    return prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  public static async getOwned(userId: string, addressId: string) {
    const address = await prisma.address.findFirst({
      where: { id: addressId, userId },
    });
    if (!address) {
      throw new NotFoundError('Address not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return address;
  }

  public static async create(userId: string, input: ReturnType<typeof addressSchema.parse>) {
    return prisma.$transaction(async (tx) => {
      const existingCount = await tx.address.count({ where: { userId } });
      const shouldBeDefault = input.isDefault || existingCount === 0;

      if (shouldBeDefault) {
        await tx.address.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.address.create({
        data: {
          userId,
          recipientName: input.recipientName,
          phone: input.phone,
          street: input.street,
          city: input.city,
          state: input.state,
          postalCode: input.postalCode,
          country: input.country,
          isDefault: shouldBeDefault,
        },
      });
    });
  }

  public static async update(
    userId: string,
    addressId: string,
    input: ReturnType<typeof updateAddressSchema.parse>
  ) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.address.findFirst({ where: { id: addressId, userId } });
      if (!existing) {
        throw new NotFoundError('Address not found', ErrorCode.RESOURCE_NOT_FOUND);
      }

      if (input.isDefault === true) {
        await tx.address.updateMany({
          where: { userId, isDefault: true, id: { not: addressId } },
          data: { isDefault: false },
        });
      }

      return tx.address.update({
        where: { id: addressId },
        data: {
          ...(input.recipientName !== undefined ? { recipientName: input.recipientName } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.street !== undefined ? { street: input.street } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.state !== undefined ? { state: input.state } : {}),
          ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
          ...(input.country !== undefined ? { country: input.country } : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        },
      });
    });
  }

  public static async setDefault(userId: string, addressId: string) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.address.findFirst({ where: { id: addressId, userId } });
      if (!existing) {
        throw new NotFoundError('Address not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
      await tx.address.updateMany({
        where: { userId, isDefault: true, id: { not: addressId } },
        data: { isDefault: false },
      });
      return tx.address.update({
        where: { id: addressId },
        data: { isDefault: true },
      });
    });
  }

  public static async remove(userId: string, addressId: string) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.address.findFirst({ where: { id: addressId, userId } });
      if (!existing) {
        throw new NotFoundError('Address not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
      await tx.address.delete({ where: { id: addressId } });

      if (existing.isDefault) {
        const next = await tx.address.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
        });
        if (next) {
          await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
        }
      }

      return { deleted: true, id: addressId };
    });
  }
}

const router: Router = Router();
router.use(authenticateAccessToken);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await AddressService.list(req.user!.userId);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Addresses retrieved');
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  validateBody(addressSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AddressService.create(req.user!.userId, req.body);
      ApiResponseBuilder.success(res, data, HttpStatus.CREATED, 'Address created');
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:addressId',
  validateBody(updateAddressSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AddressService.update(req.user!.userId, req.params.addressId!, req.body);
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Address updated');
    } catch (err) {
      next(err);
    }
  }
);

router.post('/:addressId/default', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await AddressService.setDefault(req.user!.userId, req.params.addressId!);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Default address updated');
  } catch (err) {
    next(err);
  }
});

router.delete('/:addressId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await AddressService.remove(req.user!.userId, req.params.addressId!);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Address deleted');
  } catch (err) {
    next(err);
  }
});

export const addressRoutes: Router = router;
