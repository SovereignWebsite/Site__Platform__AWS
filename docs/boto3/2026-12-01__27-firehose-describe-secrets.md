# 27. Does Firehose DescribeDeliveryStream return a credential?

Asked by iam.aws.a for security.aws.a: can read-firehose go from look-sensitive back to look? Documentation only, fetched 1 Dec 2026, no AWS call. Sources: Firehose API Reference shape pages, and the botocore model firehose 2015-08-04, walked from `DescribeDeliveryStreamOutput` down every member.

## Answer: yes, it can return a credential. Keep look-sensitive.

- **Splunk: the HEC token is returned.** `DeliveryStreamDescription.Destinations[].SplunkDestinationDescription.HECToken`. API Reference, SplunkDestinationDescription: "HECToken: A GUID you obtain from your Splunk cluster when you create a new HEC endpoint. Type: String, Length 0 to 2048." It is a member of the *description* (output) shape, not only of the configuration (input) shape. botocore does not mark it `sensitive`. When the stream uses Secrets Manager instead (`SecretsManagerConfiguration`), only the secret's ARN is returned. A stream set up with a plain token gives that token to anyone with firehose:DescribeDeliveryStream.
- **HTTP endpoint: the access key is not returned, but custom attributes are.**
  - The description's `EndpointConfiguration` is `HttpEndpointDescription`, whose only members are `Name` and `Url` (API Reference, HttpEndpointDescription). The input shape's `AccessKey` is not in it.
  - However, `RequestConfiguration.CommonAttributes[].AttributeName / AttributeValue` are returned, and botocore marks both `sensitive`. These are the custom key-value pairs sent with each request, and people do put API keys in them.
  - `Url` is also marked sensitive, and can carry a key in its query string.
- **Redshift.** `Username` is returned (marked sensitive). `Password` is not in RedshiftDestinationDescription. A Secrets Manager setup returns only `SecretARN`.
- **Snowflake.** Returned: `AccountUrl`, `User`, `Database`, `Schema`, `Table`, `SnowflakeRole`, the column names and `PrivateLinkVpceId`, all marked sensitive. `PrivateKey` and `KeyPassphrase` are not in SnowflakeDestinationDescription. A Secrets Manager setup returns only `SecretARN`.
- **Database source (CDC).** Only `SecretsManagerConfiguration.SecretARN` is returned.

## For read-firehose

- **The plain HEC token is a credential in the response**, so DescribeDeliveryStream belongs with look-sensitive.
- **The same goes for HTTP endpoint attribute values**, which may hold one.
- **A safer v1:** the page can show a stream's destination type and names, but should mask:
  - `HECToken`;
  - `CommonAttributes[].AttributeValue`;
  - the query string of `Url`.

  Masking in the page does not change what the API returns to a role that has the permission.
- **ListDeliveryStreams returns only names,** so it can stay look.
