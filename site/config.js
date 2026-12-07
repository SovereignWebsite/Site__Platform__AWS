// The owner's settings for this site. Neither value is a secret.
// googleClientId: the OAuth client ID (client aws-platform in Google Cloud project sovereign-web-platform) (type Web) made in the owner's Google Cloud project, with
//   authorised JavaScript origin https://aws.platform.sovereignweb.site. Empty: the page says so.
// templateUrl: an https S3 address of cloudformation/bootstrap.yaml. AWS's quick-create link
//   reads templates from S3 only; with it set, "Set up this account" is a single button.
//   Empty: the page offers the template as a download for the CloudFormation console instead.
window.SITE_CONFIG = {
  googleClientId: "374618197906-2c9maqqsu96dc63pk3uhbjog157j4nom.apps.googleusercontent.com",
  templateUrl: "",
  // signClientId: the OAuth client aws-platform-sign (type Web, same project, origin https://aws.platform.sovereignweb.site),
  //   for signatures that leave the browser (poc/flow-a/). Not a secret.
  //   No AWS role may ever trust it. Empty: the flow-a page will not hand out a signed bundle.
  signClientId: "374618197906-1r020e1s6eah5sf4msscvhqp28p716no.apps.googleusercontent.com"
};
