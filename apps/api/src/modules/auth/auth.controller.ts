import { Body, Controller, Get, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { config } from '../../config';
import { AllowPendingPasswordChange, AuthUser, clientIp, CurrentUser, Public } from '../../common/auth';
import { AuthService, IssuedSession } from './auth.service';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, ResetPasswordDto, ResetTokenDto } from './auth.dto';

const COOKIE = 'qra_rt';
const COOKIE_PATH = '/api/auth';

/** Sets the httpOnly refresh-token cookie of a new session (also used right after sign-up). */
export function setRefreshCookie(res: Response, s: IssuedSession) {
  res.cookie(COOKIE, s.refreshToken, { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: COOKIE_PATH, expires: s.refreshExpires });
}

export function meta(req: Request) {
  return { ip: clientIp(req), userAgent: String(req.headers['user-agent'] || '') };
}

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private setCookie(res: Response, s: IssuedSession) {
    setRefreshCookie(res, s);
  }

  private async respond(req: Request, res: Response, s: IssuedSession) {
    this.setCookie(res, s);
    const company = req.headers['x-company-id'];
    return { accessToken: s.accessToken, expiresIn: s.expiresIn, user: await this.auth.profileFor(s.userId, typeof company === 'string' ? company : undefined) };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in. Returns an access token; the refresh token is set as an httpOnly cookie.' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.auth.login(dto.companyCode, dto.login, dto.password, meta(req));
    return this.respond(req, res, s);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the refresh-token cookie and get a new access token.' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const s = await this.auth.refresh(req.cookies?.[COOKIE], meta(req));
      return await this.respond(req, res, s);
    } catch (e) {
      res.clearCookie(COOKIE, { path: COOKIE_PATH });
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign out: revokes the refresh token family and clears the cookie.' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { path: COOKIE_PATH });
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Email a one-time reset link (30 minutes) to the account with this email. Same answer for unknown emails.' })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    await this.auth.forgotPassword(dto.email, dto.lang ?? 'en', clientIp(req));
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  @Post('reset-password/check')
  @HttpCode(200)
  @ApiOperation({ summary: 'Who a reset link is for, or an error when it expired or was used.' })
  checkReset(@Body() dto: ResetTokenDto) {
    return this.auth.checkReset(dto.token);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Post('reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set a new password with a reset link. Every session of the account ends.' })
  resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.auth.resetPassword(dto.token, dto.password, clientIp(req));
  }

  @Get('me')
  @ApiBearerAuth()
  @AllowPendingPasswordChange()
  @ApiOperation({ summary: 'The signed-in user, company and employee profile.' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  @Put('password')
  @ApiBearerAuth()
  @AllowPendingPasswordChange()
  @ApiOperation({ summary: 'Change own password. Other sessions are signed out.' })
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @Req() req: Request) {
    await this.auth.changePassword(user, dto.currentPassword, dto.newPassword, req.cookies?.[COOKIE], clientIp(req));
    return { ok: true };
  }
}
