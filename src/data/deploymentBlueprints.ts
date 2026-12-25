export const FLUTTER_THEME_DART = `import 'package:flutter/material.dart';

class JanBazarBrandTheme {
  static const Color royalViolet = Color(0xFF5B14B8);
  static const Color deepViolet = Color(0xFF4A0D9E);
  static const Color magentaBerry = Color(0xFFC4007A);
  static const Color amberOrange = Color(0xFFFF6B00);
  static const Color canvasBg = Color(0xFFF8F9FB);

  static ThemeData lightTheme() {
    return ThemeData(
      useMaterial3: true,
      scaffoldBackgroundColor: canvasBg,
      colorScheme: ColorScheme.fromSeed(
        seedColor: royalViolet,
        primary: royalViolet,
        secondary: amberOrange,
        surface: Colors.white,
      ),
      fontFamily: 'PlusJakartaSans',
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.white,
        foregroundColor: Color(0xFF0F172A),
        elevation: 0,
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: royalViolet,
          foregroundColor: Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
      ),
    );
  }
}`;

export const FLUTTER_API_CLIENT_DART = `import 'package:dio/dio.dart';
import 'package:firebase_auth/firebase_auth.dart';

class JanBazarApiClient {
  final Dio _dio = Dio(BaseOptions(
    baseUrl: const String.fromEnvironment('API_BASE_URL', defaultValue: 'https://api.janbazar-erp.in'),
    connectTimeout: const Duration(seconds: 10),
  ));

  JanBazarApiClient() {
    _dio.interceptors.add(InterceptorsWrapper(
      onRequest: (options, handler) async {
        final token = await FirebaseAuth.instance.currentUser?.getIdToken();
        if (token != null) {
          options.headers['Authorization'] = 'Bearer $token';
        }
        handler.next(options);
      },
    ));
  }

  Future<Map<String, dynamic>> fetchErpDashboard() async {
    final res = await _dio.get('/api/v1/dashboard');
    return Map<String, dynamic>.from(res.data);
  }

  Future<void> createInvoice(Map<String, dynamic> payload) async {
    await _dio.post('/api/v1/invoices', data: payload);
  }
}`;

export const FASTAPI_BACKEND_PY = `from fastapi import FastAPI, Depends, HTTPException, Security
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker
from firebase_admin import auth as firebase_auth
import os

DATABASE_URL = os.getenv("POSTGRES_ASYNC_URL", "postgresql+asyncpg://user:pass@localhost:5432/janbazar_erp")
engine = create_async_engine(DATABASE_URL, pool_size=20, max_overflow=10)
AsyncSessionLocal = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

app = FastAPI(title="JanBazar ERP API", version="1.0.0")
security = HTTPBearer()

ROLE_HIERARCHY = {
    "Super Admin": 1, "Admin": 1, "Manager": 2,
    "State Dealer": 1, "District Dealer": 2, "Taluka Dealer": 3,
    "City Dealer": 4, "Village Dealer": 5, "Business Partner": 5,
    "Business Associates": 6, "Premium Users": 6,
}

async def verify_jwt_or_firebase(creds: HTTPAuthorizationCredentials = Security(security)):
    try:
        decoded = firebase_auth.verify_id_token(creds.credentials)
        return decoded
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid OAuth2 / Firebase token")

def require_roles(allowed_roles: list[str]):
    async def role_guard(user=Depends(verify_jwt_or_firebase)):
        role = user.get("role", "Premium Users")
        if role not in allowed_roles:
            raise HTTPException(status_code=403, detail="Insufficient 6-tier RBAC permissions")
        return user
    return role_guard

@app.get("/api/v1/health")
async def health():
    return {"status": "healthy", "project": "janbazar-erp-development"}`;

export const DOCKER_ECS_FARGATE = `# 1. Production Multi-Stage Dockerfile (FastAPI + Uvicorn)
FROM python:3.12-slim AS base
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY ./app ./app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "4"]

# 2. Build, Tag & Push to AWS ECR (janbazar-erp-development)
aws ecr create-repository --repository-name janbazar-erp-development --region ap-south-1
docker build -t janbazar-erp-development:latest .
docker tag janbazar-erp-development:latest <AWS_ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/janbazar-erp-development:latest
docker push <AWS_ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/janbazar-erp-development:latest

# 3. Register ECS Fargate Task Definition & Service
aws ecs create-cluster --cluster-name janbazar-erp-prod --region ap-south-1
aws ecs register-task-definition --cli-input-json file://ecs-task-definition.json
aws ecs create-service \\
  --cluster janbazar-erp-prod \\
  --service-name janbazar-api-fargate \\
  --task-definition janbazar-erp-development:1 \\
  --desired-count 2 \\
  --launch-type FARGATE \\
  --network-configuration "awsvpcConfiguration={subnets=[subnet-xxx,subnet-yyy],securityGroups=[sg-xxx],assignPublicIp=ENABLED}"`;

export const ECS_TASK_JSON = `{
  "family": "janbazar-erp-development",
  "networkMode": "awsvpc",
  "requiresCompatibilities": ["FARGATE"],
  "cpu": "1024",
  "memory": "2048",
  "executionRoleArn": "arn:aws:iam::<AWS_ACCOUNT_ID>:role/ecsTaskExecutionRole",
  "containerDefinitions": [
    {
      "name": "janbazar-fastapi",
      "image": "<AWS_ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/janbazar-erp-development:latest",
      "portMappings": [{ "containerPort": 8000, "protocol": "tcp" }],
      "secrets": [
        { "name": "POSTGRES_ASYNC_URL", "valueFrom": "arn:aws:secretsmanager:ap-south-1:<AWS_ACCOUNT_ID>:secret:janbazar/db-url" },
        { "name": "JWT_SECRET_KEY", "valueFrom": "arn:aws:secretsmanager:ap-south-1:<AWS_ACCOUNT_ID>:secret:janbazar/jwt-secret" }
      ],
      "environment": [
        { "name": "GCP_PROJECT_ID", "value": "janbazar-erp-development" },
        { "name": "FIREBASE_PROJECT_ID", "value": "janbazar-erp-development" },
        { "name": "APP_ENV", "value": "production" }
      ]
    }
  ]
}`;
