export interface AuthUserDto {
  id: string;
  email: string;
  fullName: string;
  businessName: string;
  avatarUrl: string | null;
  role: string;
}

export interface AuthTokensResponseDto {
  accessToken: string;
  refreshToken: string;
  user: AuthUserDto;
}

export interface OtpChallengeResponseDto {
  requiresVerification: true;
  email: string;
  message: string;
  devOtp?: string;
  otpPreview?: string;
}

export type LoginResultDto = AuthTokensResponseDto | OtpChallengeResponseDto;
