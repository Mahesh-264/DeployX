# AWS integration status

AWS provisioning and deployment are not implemented. DeployX does not currently create EC2, ECR, S3, IAM, CloudWatch, ALB, or Systems Manager resources. Do not provide AWS credentials expecting a live deployment.

Before implementation, define a least-privilege provider role and short-lived credential flow, require explicit provisioning approval, and add cost controls and teardown plans. AWS account setup and operational procedures are intentionally not documented as executable until the provider and infrastructure modules exist.
