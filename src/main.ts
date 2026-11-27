import './env';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import {
  createRateLimiterMiddleware,
  resolveCorsOptions,
  securityHeadersMiddleware,
} from './auth/http-security.util';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(createRateLimiterMiddleware());
  app.enableCors(resolveCorsOptions());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  const port = Number(process.env.PORT ?? 3500);
  await app.listen(port, '0.0.0.0');
}
bootstrap();
