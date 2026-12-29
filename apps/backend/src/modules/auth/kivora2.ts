import crypto from 'crypto';
import argon2 from 'argon2';
import type { UserRole, CustomerProfile, SellerProfile, Store } from '@prisma/client';
import { prisma } from '../../config/database';
import { logger } from '../../utils/logger';
import {
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    UnauthorizedError,
} from '../../utils/errors';
import { ErrorCode } from '../../constants/error-codes';
import { TokenService } from './token.service';
import { AuthOutboxService } from './auth-outbox.service';
import type { AuthResponseData, AuthTokens, SanitizedUser } from './auth.types';
import type { CustomerRegisterInput, SellerRegisterInput, LoginInput } from './auth.validation';

export interface LogoutAccessTokenContext {
    jti: string;
    familyId?: string;
    userId?: string;
    exp?: number;
}

export class AuthService {
    // Pre-hashed dummy string for timing-attack mitigation when an email does not exist
    private static readonly DUMMY_HASH =
        '$argon2id$v=19$m=65536,t=3,p=4$dummySaltForTimingMitigation$dummyHashForKivoraTimingMitigation1234567890';

    /**
     * Registers a customer account with CustomerProfile and SessionFamily transactionally
     */
    public static async registerCustomer(
        input: CustomerRegisterInput,
        meta?: { userAgent?: string; ipAddress?: string }
    ): Promise<AuthResponseData> {
        const email = input.email.toLowerCase().trim();

        // 1. Check duplicate email
        const existingUser = await prisma.user.findUnique({ where: { email } });
        if (existingUser) {
            throw new ConflictError(
                'An account with this email address already exists',
                ErrorCode.CONFLICT_ERROR
            );
        }

        // 2. Check duplicate phone if provided
        if (input.phone) {
            const existingPhone = await prisma.user.findUnique({ where: { phone: input.phone } });
            if (existingPhone) {
                throw new ConflictError(
                    'An account with this phone number already exists',
                    ErrorCode.CONFLICT_ERROR
                );
            }
        }

        // 3. Hash password using Argon2id
        const passwordHash = await argon2.hash(input.password, {
            type: argon2.argon2id,
            memoryCost: 65536,
            timeCost: 3,
            parallelism: 4,
        });

        // 4. Transactionally create User, CustomerProfile, SessionFamily, and RefreshToken
        const familyId = crypto.randomUUID();
        const { token: refreshToken, expiresAt } = TokenService.generateRefreshToken();

        const result = await prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    email,
                    passwordHash,
                    phone: input.phone || null,
                    role: 'CUSTOMER',
                    isActive: true,
                    tokenVersion: 1,
                    customerProfile: {
                        create: {
                            firstName: input.firstName.trim(),
                            lastName: input.lastName.trim(),
                        },
                    },
                },
                include: {
                    customerProfile: true,
                    sellerProfile: { include: { store: true } },
                },
            });

            await tx.sessionFamily.create({
                data: {
                    id: familyId,
                    userId: user.id,
                    isRevoked: false,
                    expiresAt,
                },
            });

            const { token: accessToken, expiresInSeconds } = TokenService.generateAccessToken({
                sub: user.id,
                email: user.email,
                role: user.role,
                familyId,
                tokenVersion: user.tokenVersion,
            });

            await tx.refreshToken.create({
                data: {
                    userId: user.id,
                    tokenHash: TokenService.hashToken(refreshToken),
                    familyId,
                    expiresAt,
                    userAgent: meta?.userAgent || null,
                    ipAddress: meta?.ipAddress || null,
                },
            });

            const tokens: AuthTokens = {
                accessToken,
                refreshToken,
                expiresIn: expiresInSeconds,
                tokenType: 'Bearer',
            };

            return {
                data: {
                    user: this.sanitizeUser(user),
                    tokens,
                },
                tokenVersion: user.tokenVersion,
                expiresInSeconds,
            };
        });

        await TokenService.cacheActiveSessionState({
            userId: result.data.user.id,
            tokenVersion: result.tokenVersion,
            isActive: true,
            familyId,
            ttlSeconds: result.expiresInSeconds,
        });

        logger.info('Customer registered successfully', { userId: result.data.user.id });
        return result.data;
    }

    /**
     * Registers a seller account with SellerProfile, Store, and SessionFamily transactionally
     */
    public static async registerSeller(
        input: SellerRegisterInput,
        meta?: { userAgent?: string; ipAddress?: string }
    ): Promise<AuthResponseData> {
        const email = input.email.toLowerCase().trim();
        const panNumber = input.panNumber.toUpperCase().trim();
        const gstin = input.gstin ? input.gstin.toUpperCase().trim() : null;

        // 1. Check duplicate email
        const existingUser = await prisma.user.findUnique({ where: { email } });
        if (existingUser) {
            throw new ConflictError(
                'An account with this email address already exists',
                ErrorCode.CONFLICT_ERROR
            );
        }

        // 2. Check duplicate phone
        if (input.phone) {
            const existingPhone = await prisma.user.findUnique({ where: { phone: input.phone } });
            if (existingPhone) {
                throw new ConflictError(
                    'An account with this phone number already exists',
                    ErrorCode.CONFLICT_ERROR
                );
            }
        }

        // 3. Check duplicate PAN number
        const existingPan = await prisma.sellerProfile.findUnique({ where: { panNumber } });
        if (existingPan) {
            throw new ConflictError(
                'A seller account with this PAN number already exists',
                ErrorCode.CONFLICT_ERROR
            );
        }

        // 4. Generate unique Store slug from storeName
        const baseSlug = input.storeName
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');

        let slug = baseSlug;
        let slugSuffix = 1;
        while (await prisma.store.findUnique({ where: { slug } })) {
            slug = `${baseSlug}-${slugSuffix}`;
            slugSuffix += 1;
        }

        // 5. Hash password using Argon2id
        const passwordHash = await argon2.hash(input.password, {
            type: argon2.argon2id,
            memoryCost: 65536,
            timeCost: 3,
            parallelism: 4,
        });

        // 6. Transactionally create User, SellerProfile, Store, SessionFamily, and RefreshToken
        const familyId = crypto.randomUUID();
        const { token: refreshToken, expiresAt } = TokenService.generateRefreshToken();

        const result = await prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    email,
                    passwordHash,
                    phone: input.phone || null,
                    role: 'SELLER',
                    isActive: true,
                    tokenVersion: 1,
                    sellerProfile: {
                        create: {
                            panNumber,
                            gstin,
                            kycVerified: false,
                            kycSubmittedAt: new Date(),
                            store: {
                                create: {
                                    name: input.storeName.trim(),
                                    slug,
                                    status: 'PENDING', // Pending KYC verification
                                },
                            },
                        },
                    },
                },
                include: {
                    customerProfile: true,
                    sellerProfile: { include: { store: true } },
                },
            });

            const storeId = user.sellerProfile?.store?.id;

            await tx.sessionFamily.create({
                data: {
                    id: familyId,
                    userId: user.id,
                    isRevoked: false,
                    expiresAt,
                },
            });

            const { token: accessToken, expiresInSeconds } = TokenService.generateAccessToken({
                sub: user.id,
                email: user.email,
                role: user.role,
                storeId,
                familyId,
                tokenVersion: user.tokenVersion,
            });

            await tx.refreshToken.create({
                data: {
                    userId: user.id,
                    tokenHash: TokenService.hashToken(refreshToken),
                    familyId,
                    expiresAt,
                    userAgent: meta?.userAgent || null,
                    ipAddress: meta?.ipAddress || null,
                },
            });

            const tokens: AuthTokens = {
                accessToken,
                refreshToken,
                expiresIn: expiresInSeconds,
                tokenType: 'Bearer',
            };

            return {
                data: {
                    user: this.sanitizeUser(user),
                    tokens,
                },
                tokenVersion: user.tokenVersion,
                expiresInSeconds,
            };
        });

        await TokenService.cacheActiveSessionState({
            userId: result.data.user.id,
            tokenVersion: result.tokenVersion,
            isActive: true,
            familyId,
            ttlSeconds: result.expiresInSeconds,
        });

        logger.info('Seller registered successfully (KYC PENDING)', {
            userId: result.data.user.id,
            storeId: result.data.user.sellerProfile?.store?.id,
        });
        return result.data;
    }

    /**
     * Authenticates user via email and password with constant-time verification
     */
    public static async login(
        input: LoginInput,
        meta?: { userAgent?: string; ipAddress?: string }
    ): Promise<AuthResponseData> {
        const email = input.email.toLowerCase().trim();

        // 1. Fetch user by email
        const user = await prisma.user.findUnique({
            where: { email },
            include: {
                customerProfile: true,
                sellerProfile: { include: { store: true } },
            },
        });

        // 2. Timing attack mitigation: verify dummy hash if user not found
        if (!user) {
            await argon2.verify(this.DUMMY_HASH, input.password).catch(() => false);
            throw new UnauthorizedError('Invalid email or password', ErrorCode.INVALID_CREDENTIALS);
        }

        // 3. Verify Argon2id password hash
        const isPasswordValid = await argon2.verify(user.passwordHash, input.password);
        if (!isPasswordValid) {
            throw new UnauthorizedError('Invalid email or password', ErrorCode.INVALID_CREDENTIALS);
        }

        // 4. Check account active status
        if (!user.isActive) {
            throw new ForbiddenError(
                'Your account has been deactivated. Please contact support.',
                ErrorCode.FORBIDDEN_ACCESS
            );
        }

        // 5. Generate token family and tokens using current durable tokenVersion
        const familyId = crypto.randomUUID();
        const storeId = user.sellerProfile?.store?.id;

        const { token: accessToken, expiresInSeconds } = TokenService.generateAccessToken({
            sub: user.id,
            email: user.email,
            role: user.role,
            storeId,
            familyId,
            tokenVersion: user.tokenVersion,
        });

        const { token: refreshToken, expiresAt } = TokenService.generateRefreshToken();

        // 6. Transactionally create SessionFamily and RefreshToken
        await prisma.$transaction(async (tx) => {
            await tx.sessionFamily.create({
                data: {
                    id: familyId,
                    userId: user.id,
                    isRevoked: false,
                    expiresAt,
                },
            });

            await tx.refreshToken.create({
                data: {
                    userId: user.id,
                    tokenHash: TokenService.hashToken(refreshToken),
                    familyId,
                    expiresAt,
                    userAgent: meta?.userAgent || null,
                    ipAddress: meta?.ipAddress || null,
                },
            });
        });

        await TokenService.cacheActiveSessionState({
            userId: user.id,
            tokenVersion: user.tokenVersion,
            isActive: user.isActive,
            familyId,
            ttlSeconds: expiresInSeconds,
        });

        logger.info('User logged in successfully', { userId: user.id, role: user.role });

        return {
            user: this.sanitizeUser(user),
            tokens: {
                accessToken,
                refreshToken,
                expiresIn: expiresInSeconds,
                tokenType: 'Bearer',
            },
        };
    }

    /**
     * Rotates a refresh token and detects token reuse (family revocation).
     * Concurrency-safe: locks the SessionFamily row (SELECT ... FOR UPDATE) and commits
     * family-wide revocation INSIDE the database transaction before returning reuse errors.
     */
    public static async refreshToken(
        refreshTokenStr: string,
        meta?: { userAgent?: string; ipAddress?: string }
    ): Promise<AuthResponseData> {
        if (!refreshTokenStr || typeof refreshTokenStr !== 'string' || refreshTokenStr.trim() === '') {
            throw new BadRequestError('Refresh token is required', ErrorCode.BAD_REQUEST);
        }

        const tokenHash = TokenService.hashToken(refreshTokenStr.trim());

        // 1. Lookup tokenHash to locate familyId
        const existingToken = await prisma.refreshToken.findUnique({
            where: { tokenHash },
        });

        if (!existingToken) {
            throw new UnauthorizedError('Invalid refresh token', ErrorCode.TOKEN_INVALID);
        }

        // 2. Serialized rotation / reuse detection transaction locked on SessionFamily
        const txOutcome = await prisma.$transaction(async (tx) => {
            // Lock the SessionFamily row first so concurrent refresh requests serialize strictly
            const families = await tx.$queryRaw<
                Array<{ id: string; isRevoked: boolean; expiresAt: Date }>
            >`SELECT "id", "isRevoked", "expiresAt" FROM "SessionFamily" WHERE "id" = ${existingToken.familyId} FOR UPDATE`;
            const family = families[0];

            // Re-read the target RefreshToken inside the lock
            const tokenRecord = await tx.refreshToken.findUnique({
                where: { id: existingToken.id },
            });

            const now = new Date();

            // Reuse detected if family or token is already revoked
            if (!family || family.isRevoked || !tokenRecord || tokenRecord.isRevoked) {
                if (family && !family.isRevoked) {
                    await tx.sessionFamily.update({
                        where: { id: family.id },
                        data: { isRevoked: true, revokedAt: now },
                    });
                }

                await tx.refreshToken.updateMany({
                    where: { familyId: existingToken.familyId, isRevoked: false },
                    data: { isRevoked: true },
                });

                const accessTtl = TokenService.computeRemainingTtlSeconds(undefined);
                const revokeUntil = new Date(Date.now() + accessTtl * 1000);
                const outboxEventId = await AuthOutboxService.enqueue(tx, 'REDIS_REVOKE_FAMILY', {
                    familyId: existingToken.familyId,
                    expiresAt: revokeUntil.toISOString(),
                });

                // Return reuse outcome so PostgreSQL commits the family revocation atomically
                return {
                    outcome: 'REUSE_DETECTED' as const,
                    familyId: existingToken.familyId,
                    userId: existingToken.userId,
                    outboxEventId,
                };
            }

            // Check token expiration
            if (tokenRecord.expiresAt < now) {
                return { outcome: 'EXPIRED' as const };
            }

            // Verify user active status
            const user = await tx.user.findUnique({
                where: { id: tokenRecord.userId },
                include: {
                    customerProfile: true,
                    sellerProfile: { include: { store: true } },
                },
            });

            if (!user || !user.isActive) {
                return { outcome: 'INACTIVE' as const };
            }

            // Conditional atomic mark old token revoked (defense-in-depth)
            const revokeUpdate = await tx.refreshToken.updateMany({
                where: { id: tokenRecord.id, isRevoked: false },
                data: { isRevoked: true },
            });

            if (revokeUpdate.count !== 1) {
                await tx.sessionFamily.update({
                    where: { id: existingToken.familyId },
                    data: { isRevoked: true, revokedAt: now },
                });
                await tx.refreshToken.updateMany({
                    where: { familyId: existingToken.familyId, isRevoked: false },
                    data: { isRevoked: true },
                });
                const accessTtl = TokenService.computeRemainingTtlSeconds(undefined);
                const outboxEventId = await AuthOutboxService.enqueue(tx, 'REDIS_REVOKE_FAMILY', {
                    familyId: existingToken.familyId,
                    expiresAt: new Date(Date.now() + accessTtl * 1000).toISOString(),
                });
                return {
                    outcome: 'REUSE_DETECTED' as const,
                    familyId: existingToken.familyId,
                    userId: existingToken.userId,
                    outboxEventId,
                };
            }

            const storeId = user.sellerProfile?.store?.id;

            // Issue new access token carrying durable familyId and tokenVersion
            const { token: newAccessToken, expiresInSeconds } = TokenService.generateAccessToken({
                sub: user.id,
                email: user.email,
                role: user.role,
                storeId,
                familyId: existingToken.familyId,
                tokenVersion: user.tokenVersion,
            });

            // Issue new opaque refresh token
            const { token: newRefreshToken, expiresAt: newExpiresAt } =
                TokenService.generateRefreshToken();

            // Update family expiry if needed and persist replacement refresh token
            if (newExpiresAt > family.expiresAt) {
                await tx.sessionFamily.update({
                    where: { id: family.id },
                    data: { expiresAt: newExpiresAt },
                });
            }

            await tx.refreshToken.create({
                data: {
                    userId: user.id,
                    tokenHash: TokenService.hashToken(newRefreshToken),
                    familyId: existingToken.familyId,
                    expiresAt: newExpiresAt,
                    userAgent: meta?.userAgent || tokenRecord.userAgent,
                    ipAddress: meta?.ipAddress || tokenRecord.ipAddress,
                },
            });

            return {
                outcome: 'ROTATED' as const,
                tokenVersion: user.tokenVersion,
                expiresInSeconds,
                data: {
                    user: this.sanitizeUser(user),
                    tokens: {
                        accessToken: newAccessToken,
                        refreshToken: newRefreshToken,
                        expiresIn: expiresInSeconds,
                        tokenType: 'Bearer' as const,
                    },
                },
            };
        });

        if (txOutcome.outcome === 'REUSE_DETECTED') {
            logger.error('CRITICAL: Refresh token reuse detected! Family revoked durably.', {
                userId: txOutcome.userId,
                familyId: txOutcome.familyId,
            });

            await AuthOutboxService.processEventsByIds([txOutcome.outboxEventId]);

            throw new UnauthorizedError(
                'Refresh token reuse detected. All active sessions in this family have been terminated for security.',
                ErrorCode.TOKEN_REUSE_DETECTED
            );
        }

        if (txOutcome.outcome === 'EXPIRED') {
            throw new UnauthorizedError('Refresh token has expired', ErrorCode.TOKEN_EXPIRED);
        }

        if (txOutcome.outcome === 'INACTIVE') {
            throw new ForbiddenError(
                'User account is inactive or has been suspended',
                ErrorCode.FORBIDDEN_ACCESS
            );
        }

        await TokenService.cacheActiveSessionState({
            userId: txOutcome.data.user.id,
            tokenVersion: txOutcome.tokenVersion,
            isActive: true,
            familyId: existingToken.familyId,
            ttlSeconds: txOutcome.expiresInSeconds,
        });

        logger.info('Refresh token rotated successfully', { userId: txOutcome.data.user.id });
        return txOutcome.data;
    }

    /**
     * Logs out the current session durably in PostgreSQL and flushes revocation to Redis via outbox.
     * Database errors propagate cleanly; never reports success if durable revocation fails.
     */
    public static async logout(
        refreshTokenStr?: string,
        accessToken?: LogoutAccessTokenContext
    ): Promise<void> {
        if (!refreshTokenStr && !accessToken) {
            return;
        }

        const outboxEventIds = await prisma.$transaction(async (tx) => {
            const eventIds: string[] = [];
            const now = new Date();
            const familyIdsToRevoke = new Set<string>();
            let resolvedUserId = accessToken?.userId;

            if (refreshTokenStr) {
                const tokenHash = TokenService.hashToken(refreshTokenStr.trim());
                const tokenRecord = await tx.refreshToken.findUnique({ where: { tokenHash } });
                if (tokenRecord) {
                    familyIdsToRevoke.add(tokenRecord.familyId);
                    resolvedUserId = resolvedUserId || tokenRecord.userId;
                }
            }

            if (accessToken?.familyId) {
                familyIdsToRevoke.add(accessToken.familyId);
            }

            const ttlSeconds = TokenService.computeRemainingTtlSeconds(accessToken?.exp);
            const revocationExpiresAt = new Date(Date.now() + ttlSeconds * 1000);

            for (const familyId of familyIdsToRevoke) {
                await tx.sessionFamily.updateMany({
                    where: { id: familyId, isRevoked: false },
                    data: { isRevoked: true, revokedAt: now },
                });
                await tx.refreshToken.updateMany({
                    where: { familyId, isRevoked: false },
                    data: { isRevoked: true },
                });
                const evtId = await AuthOutboxService.enqueue(tx, 'REDIS_REVOKE_FAMILY', {
                    familyId,
                    expiresAt: revocationExpiresAt.toISOString(),
                });
                eventIds.push(evtId);
            }

            if (accessToken?.jti) {
                const jtiExpiresAt = accessToken.exp
                    ? new Date(accessToken.exp * 1000)
                    : revocationExpiresAt;

                await tx.revokedAccessToken.upsert({
                    where: { jti: accessToken.jti },
                    create: {
                        jti: accessToken.jti,
                        userId: resolvedUserId || null,
                        expiresAt: jtiExpiresAt,
                    },
                    update: {
                        expiresAt: jtiExpiresAt,
                    },
                });

                const evtId = await AuthOutboxService.enqueue(tx, 'REDIS_REVOKE_JTI', {
                    jti: accessToken.jti,
                    expiresAt: jtiExpiresAt.toISOString(),
                });
                eventIds.push(evtId);
            }

            return eventIds;
        });

        await AuthOutboxService.processEventsByIds(outboxEventIds);
        logger.info('User session logged out durably');
    }

    /**
     * Logs out ALL active sessions across all devices by incrementing User.tokenVersion
     * and revoking all SessionFamilies and RefreshTokens atomically in PostgreSQL.
     */
    public static async logoutAll(userId: string): Promise<void> {
        const outboxEventId = await prisma.$transaction(async (tx) => {
            const now = new Date();

            const updatedUser = await tx.user.update({
                where: { id: userId },
                data: {
                    tokenVersion: { increment: 1 },
                    sessionsInvalidatedAt: now,
                },
                select: { id: true, tokenVersion: true, isActive: true },
            });

            await tx.sessionFamily.updateMany({
                where: { userId, isRevoked: false },
                data: { isRevoked: true, revokedAt: now },
            });

            await tx.refreshToken.updateMany({
                where: { userId, isRevoked: false },
                data: { isRevoked: true },
            });

            const accessTtl = TokenService.computeRemainingTtlSeconds(undefined);
            return AuthOutboxService.enqueue(tx, 'REDIS_UPDATE_USER_VERSION', {
                userId: updatedUser.id,
                tokenVersion: updatedUser.tokenVersion,
                isActive: updatedUser.isActive,
                expiresInSeconds: accessTtl,
            });
        });

        await AuthOutboxService.processEventsByIds([outboxEventId]);
        logger.info('All sessions revoked durably for user', { userId });
    }

    /**
     * Fetches the current authenticated user's profile
     */
    public static async getCurrentUser(userId: string): Promise<SanitizedUser> {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            include: {
                customerProfile: true,
                sellerProfile: { include: { store: true } },
            },
        });

        if (!user) {
            throw new NotFoundError('User profile not found', ErrorCode.RESOURCE_NOT_FOUND);
        }

        return this.sanitizeUser(user);
    }

    /**
     * Strips sensitive fields (like passwordHash) before sending User to API consumers
     */
    private static sanitizeUser(user: {
        id: string;
        email: string;
        role: UserRole;
        phone: string | null;
        isActive: boolean;
        createdAt: Date;
        updatedAt: Date;
        customerProfile?: CustomerProfile | null;
        sellerProfile?: (SellerProfile & { store?: Store | null }) | null;
    }): SanitizedUser {
        return {
            id: user.id,
            email: user.email,
            role: user.role,
            phone: user.phone,
            isActive: user.isActive,
            customerProfile: user.customerProfile
                ? {
                    id: user.customerProfile.id,
                    firstName: user.customerProfile.firstName,
                    lastName: user.customerProfile.lastName,
                    avatarUrl: user.customerProfile.avatarUrl,
                }
                : null,
            sellerProfile: user.sellerProfile
                ? {
                    id: user.sellerProfile.id,
                    panNumber: user.sellerProfile.panNumber,
                    gstin: user.sellerProfile.gstin,
                    kycVerified: user.sellerProfile.kycVerified,
                    kycSubmittedAt: user.sellerProfile.kycSubmittedAt,
                    kycApprovedAt: user.sellerProfile.kycApprovedAt,
                    rejectionReason: user.sellerProfile.rejectionReason,
                    store: user.sellerProfile.store
                        ? {
                            id: user.sellerProfile.store.id,
                            name: user.sellerProfile.store.name,
                            slug: user.sellerProfile.store.slug,
                            status: user.sellerProfile.store.status,
                        }
                        : null,
                }
                : null,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
        };
    }
}
