import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccessService } from './access.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({ imports: [AuthModule], controllers: [EmployeesController], providers: [EmployeesService, AccessService] })
export class EmployeesModule {}
