import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @ApiPropertyOptional({ example: 'camdemo', description: 'Company code. Required for employees signing in with their employee ID.' })
  @IsOptional() @IsString() @MaxLength(40)
  companyCode?: string;

  @ApiProperty({ example: 'E0001', description: 'Employee ID, username or email' })
  @IsString() @MinLength(1) @MaxLength(120)
  login: string;

  @ApiProperty({ example: 'Demo@1234' })
  @IsString() @MinLength(1) @MaxLength(200)
  password: string;
}

export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/;
export const PASSWORD_RULE_TEXT = 'Password must be at least 8 characters and contain a letter and a number.';

export class ChangePasswordDto {
  @ApiProperty() @IsString() @MaxLength(200)
  currentPassword: string;

  @ApiProperty({ description: PASSWORD_RULE_TEXT })
  @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_TEXT })
  newPassword: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'sokha@company.com' })
  @IsEmail({}, { message: 'Enter a valid email address.' }) @MaxLength(160)
  email: string;

  @ApiPropertyOptional({ enum: ['en', 'km'], description: 'Language of the email' })
  @IsOptional() @IsIn(['en', 'km'])
  lang?: 'en' | 'km';
}

export class ResetTokenDto {
  @ApiProperty({ description: 'The token from the emailed link' })
  @IsString() @MinLength(20) @MaxLength(200)
  token: string;
}

export class ResetPasswordDto extends ResetTokenDto {
  @ApiProperty({ description: PASSWORD_RULE_TEXT })
  @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_RULE_TEXT })
  password: string;
}
