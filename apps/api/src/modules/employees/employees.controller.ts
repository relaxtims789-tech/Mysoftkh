import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { ApiKeyRead, ADMIN_ROLES, AuthUser, clientIp, CurrentUser, requireCompany, Roles, STAFF_ROLES, SUPER_ADMIN_ROLES } from '../../common/auth';
import { MAX_IMAGE_BYTES, UploadsService } from '../uploads/uploads.service';
import { AccessService } from './access.service';
import { EmployeeDto, EmployeeQuery, ImportEmployeesDto, JoinAccountDto, OldAccountStatusDto, UpdateEmployeeDto } from './employees.dto';
import { EmployeesService } from './employees.service';

const uuid = new ParseUUIDPipe();

@ApiTags('Employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService, private readonly uploads: UploadsService, private readonly access: AccessService) {}

  @Get()
  @ApiKeyRead()
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Search employees (managers see their departments only).' })
  list(@Query() q: EmployeeQuery, @CurrentUser() u: AuthUser) {
    return this.employees.list(requireCompany(u), u, q);
  }

  @Get('old-accounts')
  @Roles(...SUPER_ADMIN_ROLES)
  @ApiOperation({ summary: 'Admin, HR and manager accounts without an employee record.' })
  oldAccounts(@CurrentUser() u: AuthUser) {
    return this.access.oldAccounts(requireCompany(u), u);
  }

  @Put('old-accounts/:id')
  @Roles(...SUPER_ADMIN_ROLES)
  @ApiOperation({ summary: 'Turn an old account off or on.' })
  oldAccountStatus(@Param('id', uuid) id: string, @Body() dto: OldAccountStatusDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.access.setOldAccountStatus(requireCompany(u), id, dto.status, u, clientIp(req));
  }

  @Post('old-accounts/:id/reset-password')
  @Roles(...SUPER_ADMIN_ROLES)
  @HttpCode(200)
  @ApiOperation({ summary: 'New temporary password for an account without an employee record (the owner log-in too).' })
  oldAccountReset(@Param('id', uuid) id: string, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.access.resetOldAccount(requireCompany(u), id, u, clientIp(req));
  }

  @Post(':id/join-account')
  @Roles(...SUPER_ADMIN_ROLES)
  @HttpCode(200)
  @ApiOperation({ summary: "Join an old account to this employee: their log-in gets its role, the old account is turned off." })
  joinAccount(@Param('id', uuid) id: string, @Body() dto: JoinAccountDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.access.join(requireCompany(u), id, dto.userId, u, clientIp(req));
  }

  @Get(':id')
  @ApiKeyRead()
  @Roles(...STAFF_ROLES)
  get(@Param('id', uuid) id: string, @CurrentUser() u: AuthUser) {
    return this.employees.get(requireCompany(u), id, u);
  }

  @Post()
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Add an employee and their log-in (employee ID + temporary password).' })
  create(@Body() dto: EmployeeDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.employees.create(requireCompany(u), dto, u, clientIp(req));
  }

  @Post('import')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Add or update many employees at once (rows parsed from CSV).' })
  import(@Body() dto: ImportEmployeesDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.employees.import(requireCompany(u), dto, u, clientIp(req));
  }

  @Put(':id')
  @Roles(...ADMIN_ROLES)
  update(@Param('id', uuid) id: string, @Body() dto: UpdateEmployeeDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.employees.update(requireCompany(u), id, dto, u, clientIp(req));
  }

  @Delete(':id')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Disable an employee. Their attendance history is kept.' })
  remove(@Param('id', uuid) id: string, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.employees.disable(requireCompany(u), id, u, clientIp(req));
  }

  @Post(':id/reset-device')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Unregister the employee\'s phone so they can register a new one.' })
  resetDevice(@Param('id', uuid) id: string, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.employees.resetDevice(requireCompany(u), id, u, clientIp(req));
  }

  @Post(':id/reset-password')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Issue a temporary password; the employee must change it at next sign-in.' })
  resetPassword(@Param('id', uuid) id: string, @CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.employees.resetPassword(requireCompany(u), id, u, clientIp(req));
  }

  @Post(':id/photo')
  @Roles(...ADMIN_ROLES)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } }))
  async photo(@Param('id', uuid) id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser, @Req() req: Request) {
    const companyId = requireCompany(u);
    const url = await this.uploads.saveImage(file, 'photo');
    const old = await this.employees.setPhoto(companyId, id, url, u, clientIp(req));
    this.uploads.remove(old);
    return { profilePhoto: url };
  }

  @Delete(':id/photo')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Remove the employee photo.' })
  async removePhoto(@Param('id', uuid) id: string, @CurrentUser() u: AuthUser, @Req() req: Request) {
    const old = await this.employees.setPhoto(requireCompany(u), id, null, u, clientIp(req));
    this.uploads.remove(old);
    return { profilePhoto: null };
  }
}
