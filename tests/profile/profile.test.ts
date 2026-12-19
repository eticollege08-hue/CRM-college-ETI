import { describe, expect, it, vi } from "vitest";

import { PROFILE_MESSAGES } from "../../src/modules/profile/profile.constants.js";
import { ProfileController } from "../../src/modules/profile/profile.controller.js";
import profileRoutes from "../../src/modules/profile/profile.routes.js";
import { ProfileService } from "../../src/modules/profile/profile.service.js";
import { ApiError } from "../../src/utils/error.util.js";

import type { Role } from "@prisma/client";
import type { Request, RequestHandler, Response } from "express";
import type { UserAccountService } from "../../src/modules/user-accounts/user-account.service.js";

vi.mock("#modules/user-accounts/user-account.service.js", () => ({
    userAccountService: {},
}));

const accountId = "550e8400-e29b-41d4-a716-446655440000";

describe("ProfileService", () => {
    it("delegates getOwnProfile and updateOwnProfile to UserAccountService", async () => {
        const accounts = {
            getProfileById: vi.fn().mockResolvedValue({ id: accountId, fullName: "Olena" }),
            updateProfile: vi.fn().mockResolvedValue(undefined),
        };
        const service = new ProfileService(accounts as unknown as UserAccountService);

        await expect(service.getOwnProfile(accountId)).resolves.toEqual({
            id: accountId,
            fullName: "Olena",
        });
        await service.updateOwnProfile(accountId, { fullName: "Olena K." });

        expect(accounts.getProfileById).toHaveBeenCalledExactlyOnceWith(accountId);
        expect(accounts.updateProfile).toHaveBeenCalledExactlyOnceWith(accountId, {
            fullName: "Olena K.",
        });
    });
});

describe("ProfileController", () => {
    it("updates own profile for authenticated user and returns 200", async () => {
        const service = { updateOwnProfile: vi.fn().mockResolvedValue(undefined) };
        const controller = new ProfileController(service as unknown as ProfileService);
        const req = {
            user: { userId: accountId, role: "WORKER", companyId: "c1", exp: 2000000000 },
            body: { fullName: "Updated Name" },
        } as unknown as Request;
        const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;

        await controller.updateOwnProfile(req, res);

        expect(service.updateOwnProfile).toHaveBeenCalledExactlyOnceWith(accountId, req.body);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({
            success: true,
            message: PROFILE_MESSAGES.UPDATED,
        });
    });

    it("throws 401 when req.user is missing", async () => {
        const service = { updateOwnProfile: vi.fn() };
        const controller = new ProfileController(service as unknown as ProfileService);

        await expect(
            controller.updateOwnProfile({ body: {} } as Request, {} as Response),
        ).rejects.toMatchObject({ status: 401 });
        expect(service.updateOwnProfile).not.toHaveBeenCalled();
    });
});

describe("profileRoutes", () => {
    it("mounts PATCH / with checkAuthOrigin, accessFor(ALL_ROLES), validateBody, and handler", () => {
        const patchLayer = profileRoutes.stack.find(
            (entry) =>
                entry.route?.path === "/" &&
                (entry.route as unknown as { methods?: Record<string, boolean> })?.methods?.patch,
        );
        const handlers = (patchLayer?.route?.stack ?? []).map(
            (entry) => entry.handle as RequestHandler,
        );
        expect(handlers).toHaveLength(4);

        const accessMiddleware = handlers[1]!;
        const roles: Role[] = ["OWNER", "MANAGER", "HR", "RECRUITER", "WORKER"];
        for (const role of roles) {
            const next = vi.fn();
            accessMiddleware(
                { user: { userId: accountId, role, companyId: "c1", exp: 2000000000 } } as Request,
                {} as Response,
                next,
            );
            expect(next).toHaveBeenCalledExactlyOnceWith();
        }

        const deniedNext = vi.fn();
        accessMiddleware({} as Request, {} as Response, deniedNext);
        expect(deniedNext).toHaveBeenCalledWith(expect.any(ApiError));
        expect(deniedNext).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    });
});
